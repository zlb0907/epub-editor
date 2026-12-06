# -*- coding: utf-8 -*-
"""
开放书库 · 求书服务 · PythonAnywhere 版（Flask Blueprint）

部署位置：/home/<你的用户名>/
注册方式：在 app.py 的 if __name__ == '__main__' 之前加两行（install.py 会自动做）：
    from qiushu_app import bp as qiushu_bp
    app.register_blueprint(qiushu_bp)
然后到 Web 页签点 Reload。

设计要点：
  - 页面 /qiushu/（求书者，允许被 exe webview 内嵌）、
    /qiushu/admin/<私密密钥>（管理端，禁止嵌套；旧 /qiushu/admin 一律 404）
  - API 保持根路径 /api/*，与现有系统的 /api/book-count 不冲突；
    因此 index.html / admin.html 的功能代码零改动（管理页仅改了 3 句提示文案）
  - 数据独立 SQLite：~/qiushu_data/requests.db，完全不碰现有 32699 本书的数据库
  - 身份：设备 UUID v4，求书者只能查到自己的行；链接仅在 status=ready 后才返回
  - 提醒：打开求书页拉 /api/mine，notified_at 做幂等，不会重复弹
  - 管理密码：首次打开管理页自助设置一次，写入 qiushu_data/admin_password.txt，
    重启不丢；之后 localStorage 记住，打开即见全表
"""
import hmac
import json
import os
import re
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from functools import wraps

from flask import (Blueprint, Response, abort, current_app, jsonify, redirect,
                   request)

# ── 可选：预先写死管理密码。留空 = 首次打开管理页时自己设（推荐） ──────────
# 也可设环境变量 QIUSHU_ADMIN_PASSWORD，优先级最高。
ADMIN_PASSWORD = ""

# ── 管理页私密路径 ────────────────────────────────────────────────────
# 只有拿到这串密钥的完整网址才能打开管理页；旧 /qiushu/admin 返回 404，
# 与「页面不存在」完全一致，不提示、不跳转。要换密钥就改这里，并同步更新
# 本机「管理入口（勿公开）.txt」；发行目录不放快捷方式，别公开这串密钥。
ADMIN_PATH_KEY = os.environ.get("QIUSHU_ADMIN_PATH_KEY", "").strip()

HERE = os.path.dirname(os.path.abspath(__file__))
TPL_DIR = os.path.join(HERE, "qiushu_templates")
# 安卓应用内更新源：只读目录，文件由本机 build-apk.ps1 生成的「发布/」上传，
# 不写数据库、不接收任何参数，因此不会碰现有 32699 本书的搜索逻辑。
OR_DIR = os.path.join(HERE, "or_update")
DATA_DIR = os.environ.get("QIUSHU_DATA_DIR") or os.path.join(HERE, "qiushu_data")
DB_FILE = os.path.join(DATA_DIR, "requests.db")
PWD_FILE = os.path.join(DATA_DIR, "admin_password.txt")
# 搜书系统公开书库：线上 /home/soshu/data/links.db（本文件部署在 /home/soshu/，
# 与 app.py 同级，故 HERE 就是 /home/soshu）。只增不删，不走 HTTP、不需要第二套密码。
# 环境变量 QIUSHU_LINKS_DB 可指向临时库，供 test_pa.py 使用，不碰线上数据。
LINKS_DB = os.environ.get("QIUSHU_LINKS_DB") or os.path.join(HERE, "data", "links.db")

UUID_V4 = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
RID_RE = re.compile(r"^[0-9a-f-]{36}$", re.I)
CLEAR_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
STATUSES = ("pending", "ready", "closed")

CSP_BASE = ("default-src 'self'; script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; ")
CSP_EMBED = CSP_BASE + "frame-ancestors *"
CSP_NONE = CSP_BASE + "frame-ancestors 'none'"

_db_lock = threading.Lock()
_rate_lock = threading.Lock()
_rate = {}
_db_error = None


def now():
    """与 Node 版 new Date().toISOString() 同格式，前端排序/取日期直接兼容。"""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def clean(v, maxlen):
    return ("" if v is None else str(v)).strip()[:maxlen]


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# ── 存储层：SQLite + WAL，每次请求新连接，线程安全 ──────────────────────────
@contextmanager
def connect():
    conn = sqlite3.connect(DB_FILE, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=10000")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    """模块导入时执行；失败只记下来，绝不抛异常拖垮现有搜书系统。"""
    global _db_error
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with _db_lock, connect() as c:
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("""CREATE TABLE IF NOT EXISTS requests (
                request_id  TEXT PRIMARY KEY,
                device_id   TEXT NOT NULL,
                title       TEXT NOT NULL,
                author      TEXT NOT NULL DEFAULT '',
                link        TEXT NOT NULL DEFAULT '',
                code        TEXT NOT NULL DEFAULT '',
                status      TEXT NOT NULL DEFAULT 'pending',
                created_at  TEXT NOT NULL,
                ready_at    TEXT,
                notified_at TEXT
            )""")
            c.execute("CREATE INDEX IF NOT EXISTS idx_device ON requests(device_id)")
            # 匿名使用统计：设备主表 + 每日去重表（同一设备一天只算一次）。
            c.execute("""CREATE TABLE IF NOT EXISTS usage_devices (
                device_id  TEXT PRIMARY KEY,
                first_seen TEXT NOT NULL,
                last_seen  TEXT NOT NULL,
                version    TEXT NOT NULL DEFAULT '',
                model      TEXT NOT NULL DEFAULT '',
                android    TEXT NOT NULL DEFAULT '',
                app        TEXT NOT NULL DEFAULT 'or'
            )""")
            c.execute("""CREATE TABLE IF NOT EXISTS usage_daily (
                day        TEXT NOT NULL,
                device_id  TEXT NOT NULL,
                app        TEXT NOT NULL DEFAULT 'or',
                PRIMARY KEY (day, device_id, app)
            )""")
            c.execute("CREATE INDEX IF NOT EXISTS idx_usage_day ON usage_daily(day)")
            # 兼容旧库：已有表缺 app 列时补齐（SQLite 的 CREATE IF NOT EXISTS 不会加列）。
            # 旧行统一归入开放书库（or），不影响历史统计口径。
            try:
                cols = {r[1] for r in c.execute("PRAGMA table_info(usage_devices)").fetchall()}
                if "app" not in cols:
                    c.execute("ALTER TABLE usage_devices ADD COLUMN app TEXT NOT NULL DEFAULT 'or'")
                cols = {r[1] for r in c.execute("PRAGMA table_info(usage_daily)").fetchall()}
                if "app" not in cols:
                    c.execute("ALTER TABLE usage_daily ADD COLUMN app TEXT NOT NULL DEFAULT 'or'")
            except Exception as _e:
                # 迁移失败不让整个库初始化挂掉；日志可由 /api/health 观察
                print("usage app column migration skipped:", _e)
            # 用户建议：只存内容、匿名设备号、版本、机型和时间，不碰任何书库数据。
            c.execute("""CREATE TABLE IF NOT EXISTS suggestions (
                suggest_id TEXT PRIMARY KEY,
                device_id  TEXT NOT NULL DEFAULT '',
                text       TEXT NOT NULL,
                contact    TEXT NOT NULL DEFAULT '',
                version    TEXT NOT NULL DEFAULT '',
                model      TEXT NOT NULL DEFAULT '',
                app        TEXT NOT NULL DEFAULT 'or',
                created_at TEXT NOT NULL
            )""")
            c.execute("CREATE INDEX IF NOT EXISTS idx_suggest_time ON suggestions(created_at)")
            try:
                cols = {r[1] for r in c.execute("PRAGMA table_info(suggestions)").fetchall()}
                if "app" not in cols:
                    c.execute("ALTER TABLE suggestions ADD COLUMN app TEXT NOT NULL DEFAULT 'or'")
            except Exception as _e:
                print("suggest app column migration skipped:", _e)
    except Exception as e:                                    # noqa: BLE001
        _db_error = str(e)


def db_guard():
    if _db_error:
        raise ApiError("求书数据库不可用：" + _db_error, 503)


def rowdict(r):
    return dict(r) if r is not None else None


def db_get(rid):
    with connect() as c:
        return rowdict(c.execute(
            "SELECT * FROM requests WHERE request_id=?", (rid,)).fetchone())


def db_list_by_device(did):
    with connect() as c:
        return [rowdict(x) for x in c.execute(
            "SELECT * FROM requests WHERE device_id=? ORDER BY created_at DESC",
            (did,)).fetchall()]


def db_list_all():
    with connect() as c:
        return [rowdict(x) for x in c.execute(
            "SELECT * FROM requests ORDER BY created_at DESC").fetchall()]


def db_insert(r):
    with _db_lock, connect() as c:
        c.execute("""INSERT INTO requests
            (request_id, device_id, title, author, link, code, status,
             created_at, ready_at, notified_at)
            VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (r["request_id"], r["device_id"], r["title"], r["author"],
             r["link"], r["code"], r["status"], r["created_at"],
             r["ready_at"], r["notified_at"]))


def db_update(rid, patch):
    if not patch:
        return db_get(rid)
    cols = ", ".join(k + "=?" for k in patch)
    with _db_lock, connect() as c:
        c.execute("UPDATE requests SET " + cols + " WHERE request_id=?",
                  list(patch.values()) + [rid])
    return db_get(rid)


def db_ack(rid, did):
    """COALESCE 保证重复点「知道了」幂等，且只作用于自己的行。"""
    with _db_lock, connect() as c:
        cur = c.execute("""UPDATE requests SET notified_at=COALESCE(notified_at, ?)
                           WHERE request_id=? AND device_id=?""", (now(), rid, did))
        if cur.rowcount == 0:
            return None
    return db_get(rid)


def db_delete_by_device(did):
    """「清理记录」：物理删除该设备的全部行，返回删除条数。"""
    with _db_lock, connect() as c:
        return c.execute("DELETE FROM requests WHERE device_id=?", (did,)).rowcount


def build_clear_filter(body):
    """管理端清理：按勾选编号 / 状态 / 提交日期组合出 WHERE。
    空条件一律拒绝（防止误清空全表）；多个条件之间是 AND。"""
    where, args = [], []
    ids = body.get("ids")
    if ids is not None:
        if not isinstance(ids, list) or not ids or len(ids) > 100:
            raise ApiError("ids 必须是 1–100 个编号的数组")
        safe = []
        for rid in ids:
            rid = clean(rid, 36)
            if not RID_RE.match(rid):
                raise ApiError("编号格式不正确")
            safe.append(rid)
        where.append("request_id IN (" + ",".join("?" for _ in safe) + ")")
        args.extend(safe)
    status = body.get("status")
    if status:
        if status not in STATUSES:
            raise ApiError("status 只能是 pending / ready / closed")
        where.append("status=?")
        args.append(status)
    before = body.get("before")
    if before:
        before = clean(before, 10)
        if not CLEAR_DATE_RE.match(before):
            raise ApiError("日期需为 YYYY-MM-DD")
        where.append("substr(created_at,1,10) < ?")
        args.append(before)
    if not where:
        raise ApiError("请至少选择一个清理条件")
    return " AND ".join(where), args


# ── 求书 → 搜书系统书库：只增不删、失败不阻断主流程 ────────────────────────
def push_to_library(row):
    """写进公开书库 links(filename, url)；按 url 去重，失败不阻断主流程。"""
    link = (row.get("link") or "").strip()
    title = (row.get("title") or "").strip()
    if not link or not title:
        return "skip"
    author = (row.get("author") or "").strip()
    base = title[:-4] if title.lower().endswith(".txt") else title
    filename = base + (" 作者：" + author if author else "") + ".txt"
    conn = None
    try:
        conn = sqlite3.connect(LINKS_DB, timeout=5)
        conn.execute("PRAGMA busy_timeout=5000")
        # 线上 links 表未声明 UNIQUE（table_info 两列均可空），
        # 不能只靠 INSERT OR IGNORE；显式查重再插，索引有无都幂等。
        if conn.execute("SELECT 1 FROM links WHERE url=? LIMIT 1", (link,)).fetchone():
            return "duplicate"
        conn.execute("INSERT OR IGNORE INTO links (filename, url) VALUES (?, ?)",
                     (filename, link))
        conn.commit()
        return "added"
    except Exception as e:                                    # noqa: BLE001
        try:
            current_app.logger.warning("同步到 links.db 失败：%s", e)
        except Exception:                                     # noqa: BLE001
            pass
        return "error"
    finally:
        if conn is not None:
            conn.close()


# ── 管理密码 ───────────────────────────────────────────────────────────────
def current_password():
    """返回 (密码, 来源)。来源 none 表示尚未设置，允许首次自助设置一次。"""
    env = (os.environ.get("QIUSHU_ADMIN_PASSWORD") or "").strip()
    if env:
        return env, "env"
    try:
        with open(PWD_FILE, encoding="utf-8") as f:
            v = f.read().strip()
        if v:
            return v, "file"
    except OSError:
        pass
    v = (ADMIN_PASSWORD or "").strip()
    if v:
        return v, "const"
    return "", "none"


def is_admin():
    pwd, _ = current_password()
    return bool(pwd) and hmac.compare_digest(
        request.headers.get("X-Admin-Token", ""), pwd)


def admin_only(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not is_admin():
            return jsonify(error="管理口令不正确"), 401
        return fn(*args, **kwargs)
    return wrapper


# ── 内存滑动窗口限频（免费版 1 个 worker 够用；多实例需换集中式计数） ───────
def rate_limit(key, limit, window_ms):
    t = time.time()
    with _rate_lock:
        for k, v in list(_rate.items()):
            if t >= v[1]:
                _rate.pop(k, None)
        cur = _rate.get(key)
        if not cur or t >= cur[1]:
            _rate[key] = [1, t + window_ms / 1000.0]
            return True
        if cur[0] >= limit:
            return False
        cur[0] += 1
        return True


# ── 业务规则：与 Node 版 server.mjs 完全一致 ───────────────────────────────
def public_row(r):
    out = {k: r.get(k) for k in
           ("request_id", "title", "author", "status", "created_at")}
    out["ready_at"] = r.get("ready_at") or None
    out["notified_at"] = r.get("notified_at") or None
    if r["status"] == "ready":
        out["link"] = r.get("link") or ""
        out["code"] = r.get("code") or ""
    return out


def apply_patch(rid, body):
    if not isinstance(body, dict):
        body = {}
    if not RID_RE.match(rid or ""):
        raise ApiError("编号格式不正确")
    before = db_get(rid)
    if not before:
        raise ApiError("记录不存在", 404)

    patch = {}
    if "link" in body:
        patch["link"] = clean(body.get("link"), 500)
    if "code" in body:
        patch["code"] = clean(body.get("code"), 32)

    want = body.get("status")
    if want is not None and want not in STATUSES:
        raise ApiError("status 只能是 pending / ready / closed")

    final_link = patch.get("link", before["link"])
    if want == "ready" and not final_link:
        raise ApiError("标记为「已找到」前请先填写链接")

    # 首次补上链接即自动置 ready：保证「填了链接 = 触发提醒」，不会漏
    if final_link and not before["link"] and (want is None or want == "pending"):
        want = "ready"
    if want is not None:
        patch["status"] = want
    if want == "ready" and not before["ready_at"]:
        patch["ready_at"] = now()
    if not patch:
        raise ApiError("没有可更新的字段")
    after = db_update(rid, patch)
    # 只在链接/状态变化的这一轮同步；只增不删，失败不影响求书保存。
    # 单行 PATCH 与「保存全部」batch 都走这里，改一处即全覆盖。
    if (("link" in patch or want == "ready") and after
            and after.get("status") == "ready" and (after.get("link") or "").strip()):
        push_to_library(after)
    return after


def read_body(limit):
    if request.content_length and request.content_length > limit:
        raise ApiError("请求体过大", 413)
    return request.get_json(silent=True) or {}


# ── 页面 ───────────────────────────────────────────────────────────────────
def read_page(name, embed):
    path = os.path.join(TPL_DIR, name)
    try:
        with open(path, encoding="utf-8") as f:
            html = f.read()
    except OSError:
        return Response("缺少模板文件：" + path, 500,
                        {"Content-Type": "text/plain; charset=utf-8"})
    headers = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        # 提交页允许被 exe webview / Android WebView 嵌入；管理页禁止任何嵌套
        "Content-Security-Policy": CSP_EMBED if embed else CSP_NONE,
    }
    if not embed:
        headers["X-Frame-Options"] = "DENY"
    return Response(html, 200, headers)


bp = Blueprint("qiushu", __name__)


@bp.errorhandler(ApiError)
def on_api_error(e):
    return jsonify(error=str(e)), e.status


@bp.route("/qiushu")
@bp.route("/qiushu/")
def page_index():
    return read_page("index.html", True)


@bp.route("/shuku")
@bp.route("/shuku/")
def page_shuku():
    # 云书库：只读内嵌页。页面自己同源 fetch 现有 /search?kw=，
    # 因此不碰现有 32699 本书的数据库、表结构和 app.py 的搜索逻辑。
    return read_page("shuku.html", True)


@bp.route("/qiushu/admin")
def page_admin_legacy():
    # 旧地址当成不存在，避免被猜到或被扫描器发现
    abort(404)


@bp.route("/qiushu/admin/<key>")
def page_admin(key):
    if not hmac.compare_digest(key, ADMIN_PATH_KEY):
        abort(404)
    return read_page("admin.html", False)


# ── 用户建议：公开提交页 / 私密管理端只读 ───────────────────────────────────
@bp.route("/suggest")
@bp.route("/suggest/")
def page_suggest():
    return read_page("suggest.html", True)


@bp.route("/api/suggest", methods=["POST"])
def api_suggest_create():
    db_guard()
    body = read_body(4096)
    did = clean(body.get("device_id"), 64)
    if not UUID_V4.match(did):
        raise ApiError("device_id 格式不正确")
    text = clean(body.get("text"), 1000)
    if len(text) < 4:
        raise ApiError("建议内容太短（至少 4 个字）")
    if not rate_limit("suggest:" + did, 5, 3600000):
        raise ApiError("提交太频繁，请一小时后再试", 429)
    app = clean(body.get("app"), 16) or "or"
    if app not in ("or", "epub"):
        app = "or"
    sid = str(uuid.uuid4())
    with _db_lock, connect() as c:
        c.execute("""INSERT INTO suggestions
            (suggest_id, device_id, text, contact, version, model, app, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (sid, did, text, clean(body.get("contact"), 120),
             clean(body.get("version"), 24), clean(body.get("model"), 80), app, now()))
    return jsonify(ok=True, suggest_id=sid, app=app)


@bp.route("/api/suggest/all")
@admin_only
def api_suggest_all():
    db_guard()
    app = clean(request.args.get("app"), 16) or "all"
    if app not in ("or", "epub", "all"):
        app = "all"
    where = "" if app == "all" else " WHERE app=?"
    args = () if app == "all" else (app,)
    with connect() as c:
        rows = c.execute("SELECT * FROM suggestions" + where +
                         " ORDER BY created_at DESC LIMIT 300", args).fetchall()
    return jsonify(app=app, items=[dict(r) for r in rows])


# ── 匿名使用统计：只记设备数 / 活跃度 / 版本机型，绝不收集书库内容 ──────────
@bp.route("/or/ping", methods=["POST"])
def api_ping():
    db_guard()
    body = read_body(2048)
    did = clean(body.get("device_id"), 64)
    if not UUID_V4.match(did):
        raise ApiError("device_id 格式不正确")
    if not rate_limit("ping:" + did, 12, 60000):
        return jsonify(ok=True, throttled=True)
    t = now()
    day = t[:10]
    ver = clean(body.get("version"), 24)
    model = clean(body.get("model"), 80)
    android = clean(body.get("android"), 24)
    app = clean(body.get("app"), 16) or "or"
    if app not in ("or", "epub"):
        app = "or"
    with _db_lock, connect() as c:
        row = c.execute("SELECT first_seen FROM usage_devices WHERE device_id=? AND app=?",
                        (did, app)).fetchone()
        if row:
            c.execute("""UPDATE usage_devices SET last_seen=?, version=?, model=?, android=?
                WHERE device_id=? AND app=?""", (t, ver, model, android, did, app))
        else:
            c.execute("""INSERT INTO usage_devices
                (device_id, first_seen, last_seen, version, model, android, app)
                VALUES (?, ?, ?, ?, ?, ?, ?)""", (did, t, t, ver, model, android, app))
        c.execute("INSERT OR IGNORE INTO usage_daily(day, device_id, app) VALUES (?, ?, ?)",
                  (day, did, app))
    return jsonify(ok=True, app=app)


def _day_ago(n):
    return (datetime.now(timezone.utc) - timedelta(days=n)).strftime("%Y-%m-%d")


@bp.route("/or/stats")
@admin_only
def api_stats():
    db_guard()
    today = now()[:10]
    app = clean(request.args.get("app"), 16) or "all"
    if app not in ("or", "epub", "all"):
        app = "all"
    # app=all 保持旧口径（两个 App 合在一起）；or/epub 只统计对应来源。
    where = "" if app == "all" else " WHERE app=?"
    args = () if app == "all" else (app,)
    with connect() as c:
        total = c.execute("SELECT COUNT(*) AS n FROM usage_devices" + where, args).fetchone()["n"]
        d_today = c.execute(
            "SELECT COUNT(*) AS n FROM usage_daily WHERE day=?" +
            ("" if app == "all" else " AND app=?"), (today,) + args).fetchone()["n"]
        d7 = c.execute("SELECT COUNT(DISTINCT device_id) AS n FROM usage_daily WHERE day>=?" +
                       ("" if app == "all" else " AND app=?"),
                       (_day_ago(6),) + args).fetchone()["n"]
        d30 = c.execute("SELECT COUNT(DISTINCT device_id) AS n FROM usage_daily WHERE day>=?" +
                        ("" if app == "all" else " AND app=?"),
                        (_day_ago(29),) + args).fetchone()["n"]
        new7 = c.execute(
            "SELECT COUNT(*) AS n FROM usage_devices WHERE substr(first_seen,1,10)>=?" +
            ("" if app == "all" else " AND app=?"),
            (_day_ago(6),) + args).fetchone()["n"]
        versions = [dict(r) for r in c.execute(
            "SELECT COALESCE(NULLIF(version,''),'未知') AS label, COUNT(*) AS n "
            "FROM usage_devices" + where + " GROUP BY label ORDER BY n DESC LIMIT 10",
            args).fetchall()]
        # 机型分布按「最近活跃的 10 台设备」滚动统计，新设备上报后即可反映；
        # 版本分布仍保持累计全量口径（看长期占比）。
        models = [dict(r) for r in c.execute(
            "SELECT COALESCE(NULLIF(model,''),'未知') AS label, COUNT(*) AS n FROM ("
            "SELECT model FROM usage_devices" + where +
            " ORDER BY last_seen DESC LIMIT 10) GROUP BY label ORDER BY n DESC LIMIT 10",
            args).fetchall()]
        trend = [dict(r) for r in c.execute(
            "SELECT day, COUNT(*) AS n FROM usage_daily WHERE day>=?" +
            ("" if app == "all" else " AND app=?") +
            " GROUP BY day ORDER BY day", (_day_ago(29),) + args).fetchall()]
        last = c.execute("SELECT MAX(last_seen) AS v FROM usage_devices" + where,
                         args).fetchone()["v"]
    return jsonify(app=app, total=total, today=d_today, active_7d=d7, active_30d=d30,
                   new_7d=new7, versions=versions, models=models,
                   trend=trend, last_seen=last, generated_at=now())


@bp.route("/api/health")
def api_health():
    return jsonify(ok=True, driver="sqlite", time=now())


# ── 管理密码状态与设置 ─────────────────────────────────────────────────────
@bp.route("/api/admin/status")
def api_status():
    _, source = current_password()
    return jsonify(local=False, custom=(source != "none"),
                   from_env=(source == "env"), can_init=(source == "none"))


@bp.route("/api/admin/init", methods=["POST"])
def api_init():
    _, source = current_password()
    if source == "env":
        raise ApiError("管理口令由环境变量 QIUSHU_ADMIN_PASSWORD 指定，请改环境变量", 409)
    # 首次部署允许自助设置一次；之后必须带当前密码，防止别人远程把管理员锁在外面
    if source != "none" and not is_admin():
        raise ApiError("请先输入当前管理密码", 401)
    body = read_body(16 * 1024)
    pw = (body.get("password") or "").strip() if isinstance(body, dict) else ""
    if not (4 <= len(pw) <= 64) or "\n" in pw or "\r" in pw:
        raise ApiError("密码长度需 4–64 个字符，且不能含换行")
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(PWD_FILE, "w", encoding="utf-8") as f:
        f.write(pw + "\n")
    try:
        os.chmod(PWD_FILE, 0o600)
    except OSError:
        pass
    return jsonify(ok=True)


# ── 公开接口 ───────────────────────────────────────────────────────────────
@bp.route("/api/requests", methods=["POST"])
def api_create():
    db_guard()
    body = read_body(16 * 1024)
    did = clean(body.get("device_id"), 36)
    if not UUID_V4.match(did):
        raise ApiError("device_id 不是合法的 UUID v4")
    if not rate_limit("post:" + did, 5, 60_000):
        raise ApiError("提交太频繁，请稍后再试", 429)
    title = clean(body.get("title"), 120)
    author = clean(body.get("author"), 80)
    if not title:
        raise ApiError("书名不能为空")
    rid = str(uuid.uuid4())
    db_insert({
        "request_id": rid, "device_id": did, "title": title, "author": author,
        "link": "", "code": "", "status": "pending", "created_at": now(),
        "ready_at": None, "notified_at": None,
    })
    return jsonify(request_id=rid, short_id=rid[:8]), 201


@bp.route("/api/mine")
def api_mine():
    db_guard()
    did = clean(request.args.get("device_id"), 36)
    if not UUID_V4.match(did):
        raise ApiError("device_id 不是合法的 UUID v4")
    if not rate_limit("mine:" + did, 120, 60_000):
        raise ApiError("查询太频繁，请稍后再试", 429)
    rows = db_list_by_device(did)
    unread = sum(1 for r in rows if r["status"] == "ready" and not r["notified_at"])
    # unread_count 给未来的导航铃铛用；L1 阶段网页也拿它渲染顶部横幅
    return jsonify(requests=[public_row(r) for r in rows], unread_count=unread)


@bp.route("/api/ack", methods=["POST"])
def api_ack():
    db_guard()
    body = read_body(16 * 1024)
    did = clean(body.get("device_id"), 36)
    rid = clean(body.get("request_id"), 36)
    if not UUID_V4.match(did) or not UUID_V4.match(rid):
        raise ApiError("参数格式不正确")
    row = db_ack(rid, did)
    if not row:
        raise ApiError("记录不存在", 404)   # 不区分「不是你的」，避免探测
    return jsonify(ok=True, notified_at=row["notified_at"])


@bp.route("/api/mine/clear", methods=["POST"])
def api_clear():
    """「清理记录」：清空本设备的全部求书；只删自己的行，不影响其他设备。"""
    db_guard()
    body = read_body(16 * 1024)
    did = clean(body.get("device_id"), 36)
    if not UUID_V4.match(did):
        raise ApiError("device_id 不是合法的 UUID v4")
    if not rate_limit("clear:" + did, 10, 60_000):
        raise ApiError("操作太频繁，请稍后再试", 429)
    return jsonify(ok=True, deleted=db_delete_by_device(did))


# ── 管理接口（全部需要口令） ───────────────────────────────────────────────
@bp.route("/api/all")
@admin_only
def api_all():
    db_guard()
    return jsonify(requests=db_list_all())


@bp.route("/api/requests/<rid>", methods=["PATCH"])
@admin_only
def api_patch(rid):
    db_guard()
    after = apply_patch(rid, read_body(16 * 1024))
    return jsonify(request=after, writable_fields=["link", "code", "status"])


@bp.route("/api/requests/batch", methods=["POST"])
@admin_only
def api_batch():
    """「保存全部」：一次提交所有改动过的行；单行失败不影响其他行。"""
    db_guard()
    body = read_body(256 * 1024)
    items = body.get("items") if isinstance(body, dict) else None
    if not isinstance(items, list) or not items or len(items) > 100:
        raise ApiError("items 必须是 1–100 条的数组")
    results = []
    for item in items:
        rid = str((item or {}).get("request_id", "")) if isinstance(item, dict) else ""
        try:
            apply_patch(rid, item or {})
            results.append({"request_id": rid, "ok": True})
        except ApiError as e:
            results.append({"request_id": rid, "ok": False, "error": str(e)})
    return jsonify(updated=sum(1 for r in results if r["ok"]), results=results)


@bp.route("/api/admin/clear", methods=["POST"])
@admin_only
def api_admin_clear():
    """清理求书记录：默认只预览，confirm=true 才真删。
    支持勾选编号 / 按状态 / 按提交日期（多个条件 AND）。
    只删 requests 表，绝不触碰已同步到 links.db 的公开书库。"""
    db_guard()
    if not rate_limit("admin:clear", 60, 60000):
        raise ApiError("操作太频繁，请稍后再试", 429)
    body = read_body(16 * 1024)
    if not isinstance(body, dict):
        raise ApiError("参数格式不正确")
    where, args = build_clear_filter(body)
    with connect() as c:
        rows = c.execute(
            "SELECT title, status, created_at FROM requests WHERE " + where
            + " ORDER BY created_at DESC", args).fetchall()
    note = "删除求书记录不会删除已同步到搜书系统书库的书籍"
    sample = [dict(title=r["title"], status=r["status"]) for r in rows[:5]]
    if body.get("preview") or body.get("confirm") is not True:
        return jsonify(ok=True, preview=True, count=len(rows), sample=sample,
                       library_note=note)
    with _db_lock, connect() as c:
        deleted = c.execute("DELETE FROM requests WHERE " + where, args).rowcount
    return jsonify(ok=True, preview=False, deleted=deleted, library_note=note)


# ── 安卓应用内更新源 ──────────────────────────────────────────────────────
# /or/update.json   版本清单（versionCode / 更新说明 / 下载地址 / APK 的 sha256）
# /or/OpenReader.apk 安装包
# /or/              给人工下载用的极简页面，也是 fallback_url 的落点
# 三个路由都只读固定文件、无用户输入，不做路径拼接，天然没有目录遍历风险。
OR_HEADERS = {
    "Cache-Control": "no-store, max-age=0",
    "Access-Control-Allow-Origin": "*",
}


def read_or_file(name):
    try:
        with open(os.path.join(OR_DIR, name), "rb") as f:
            return f.read()
    except OSError:
        return None


@bp.route("/or/update.json")
def api_update_manifest():
    raw = read_or_file("update.json")
    if raw is None:
        return Response("尚未上传 update.json：把本机 发布/ 目录里的两个文件传到 ~/or_update/",
                        404, {"Content-Type": "text/plain; charset=utf-8",
                              "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS,
                                   **{"Content-Type": "application/json; charset=utf-8"}))


@bp.route("/or/OpenReader.apk")
def api_update_apk():
    raw = read_or_file("OpenReader.apk")
    if raw is None:
        return Response("尚未上传 OpenReader.apk", 404,
                        {"Content-Type": "text/plain; charset=utf-8",
                         "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS, **{
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="OpenReader.apk"',
    }))


# ── PC 版热更新源（与安卓同一套只读白名单，不接收任何参数）─────────────
@bp.route("/or/pc-update.json")
def api_pc_update_manifest():
    raw = read_or_file("pc-update.json")
    if raw is None:
        return Response("尚未上传 pc-update.json", 404,
                        {"Content-Type": "text/plain; charset=utf-8",
                         "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS,
                                   **{"Content-Type": "application/json; charset=utf-8"}))


@bp.route("/or/pc-patch.json")
def api_pc_patch():
    raw = read_or_file("pc-patch.json")
    if raw is None:
        return Response("尚未上传 pc-patch.json", 404,
                        {"Content-Type": "text/plain; charset=utf-8",
                         "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS, **{
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pc-patch.json"',
    }))


# ── 大版本完整安装包下载入口 ──────────────────────────────────────────────
# 客户端与下载页都只认本域 /or/pc-full，由服务端 302 到实际网盘地址；
# 换落点只需改发布清单的 full_url，不用重出 97 MB 的 exe、不用改客户端。
PC_FULL_URL = "https://share.feijipan.com/s/FdzbBKXs"


def pc_full_url():
    raw = read_or_file("pc-update.json")
    if raw:
        try:
            u = str((json.loads(raw.decode("utf-8-sig")) or {}).get("full_url", ""))
            # 只放行 https 绝对地址，且不含引号/空白，杜绝开放重定向与属性注入。
            if re.match(r"^https://[A-Za-z0-9._~:/?#@!$&'()*+,;=%\[\]-]+$", u):
                return u
        except (ValueError, UnicodeDecodeError, AttributeError, TypeError):
            pass
    return PC_FULL_URL


@bp.route("/or/pc-full")
def go_pc_full():
    return redirect(pc_full_url(), 302)


@bp.route("/or/")
def page_update():
    raw = read_or_file("update.json")
    info = {}
    if raw:
        try:
            info = json.loads(raw.decode("utf-8-sig")) or {}
        except (ValueError, UnicodeDecodeError, AttributeError):
            info = {}
    pc_raw = read_or_file("pc-update.json")
    pc_code = "-"
    if pc_raw:
        try:
            pc_code = str(int((json.loads(pc_raw.decode("utf-8-sig")) or {}).get("code", 0)))
        except (ValueError, TypeError, UnicodeDecodeError, AttributeError):
            pass
    pc_ready = pc_raw is not None and os.path.isfile(os.path.join(OR_DIR, "pc-patch.json"))
    pc_link = '<a href="/or/pc-patch.json">下载 PC 补丁</a>' if pc_ready else ''
    full_link = ('<a href="/or/pc-full" style="display:inline-block;padding:10px 18px;'
                 'background:#0a8f5b;color:#fff;border-radius:8px;text-decoration:none">'
                 '下载 PC 完整安装包（大版本）</a>')
    # 只展示来自本地发布文件的数字，不回显任何自由文本，避免转义问题。
    name = str(info.get("name", "未发布"))
    code = str(info.get("code", "-"))
    ready = os.path.isfile(os.path.join(OR_DIR, "OpenReader.apk"))
    link = ('<a href="/or/OpenReader.apk" style="display:inline-block;padding:10px 18px;'
            'background:#2a6df4;color:#fff;border-radius:8px;text-decoration:none">'
            '下载 OpenReader.apk</a>') if ready else '<p>OpenReader.apk 尚未上传。</p>'
    body = ("<!doctype html><meta charset=utf-8><meta name=viewport "
            "content='width=device-width,initial-scale=1'>"
            "<title>开放书库 · 下载</title>"
            "<div style='max-width:520px;margin:48px auto;font:16px/1.8 system-ui,sans-serif;"
            "padding:0 16px'><h2>开放书库 · 安卓版</h2>"
            f"<p>版本 {name}（versionCode {code}）</p>{link}"
            "<p style='color:#888;font-size:13px'>安装时系统若提示「未知来源」，允许一次即可；"
            "覆盖安装不会清空本地书库。</p>"
            "<h3>PC 单文件版</h3>"
            f"<p>{full_link}</p>"
            "<p style='color:#888;font-size:13px'>只在需要更换运行时的大版本时才重新下载整包；"
            "平时的小更新软件会自动完成。覆盖安装不会清空书库。</p>"
            f"<p>PC 版补丁 code {pc_code} {pc_link}</p></div>")
    return Response(body, 200, {"Content-Type": "text/html; charset=utf-8",
                                "Cache-Control": "no-store"})


# 导入即建表；出错只让 /api/* 返回 503，不影响 app.py 其余路由
init_db()

# ── EPUB 编辑器安卓更新源（V1.11）──────────────────────────────────────
# /epub/update.json    版本清单
# /epub/EpubEditor.apk 安装包
# /epub/               人工下载页
# 只读固定文件，不拼接用户输入；每次请求实时读盘，发版无需 Reload。
EPUB_DIR = os.path.join(HERE, "epub_update")


def read_epub_file(name):
    try:
        with open(os.path.join(EPUB_DIR, name), "rb") as f:
            return f.read()
    except OSError:
        return None


@bp.route("/epub/update.json")
def api_epub_update_manifest():
    raw = read_epub_file("update.json")
    if raw is None:
        return Response("尚未上传 update.json", 404,
                        {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS,
                                   **{"Content-Type": "application/json; charset=utf-8"}))


@bp.route("/epub/EpubEditor.apk")
def api_epub_update_apk():
    raw = read_epub_file("EpubEditor.apk")
    if raw is None:
        return Response("尚未上传 EpubEditor.apk", 404,
                        {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS, **{
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="EpubEditor.apk"',
    }))


@bp.route("/epub/")
def epub_download_page():
    raw = read_epub_file("EpubEditor.apk")
    size = f"{len(raw) // 1024} KB" if raw else "未上传"
    return Response(
        "<!doctype html><meta charset=utf-8><title>EPUB 编辑器</title>"
        "<h2>EPUB 编辑器 · Android</h2>"
        "<p>安装包：" + size + "</p>"
        "<p><a href='/epub/EpubEditor.apk'>下载最新版 APK</a></p>",
        200, {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store"})


# ── EPUB 编辑器 PC 端更新源 ────────────────────────────────────────────
# /epub/pc/pc-update.json  更新清单（冷启动检查）
# /epub/pc/pc-patch.json   业务补丁（dist + electron 壳，sha256 校验）
# 与安卓同一口径：只读固定文件，不拼接用户输入；实时读盘，发版无需 Reload。
EPUB_PC_DIR = os.path.join(EPUB_DIR, "pc")


def read_epub_pc_file(name):
    try:
        with open(os.path.join(EPUB_PC_DIR, name), "rb") as f:
            return f.read()
    except OSError:
        return None


@bp.route("/epub/pc/pc-update.json")
def api_epub_pc_update_manifest():
    raw = read_epub_pc_file("pc-update.json")
    if raw is None:
        return Response("尚未上传 pc-update.json", 404,
                        {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS,
                                   **{"Content-Type": "application/json; charset=utf-8"}))


@bp.route("/epub/pc/pc-patch.json")
def api_epub_pc_patch():
    raw = read_epub_pc_file("pc-patch.json")
    if raw is None:
        return Response("尚未上传 pc-patch.json", 404,
                        {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"})
    return Response(raw, 200, dict(OR_HEADERS, **{
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pc-patch.json"',
    }))
