@echo off
chcp 65001 >nul
title EPUB 编辑器 - 一键打包 APK
cd /d "%~dp0android"

echo ============================================
echo   EPUB 编辑器 - 一键打包 APK
echo ============================================
echo.

REM 所有路径锁定到 D 盘，绝不占用 C 盘
set "JAVA_HOME=D:\Android\jdk-17"
set "ANDROID_HOME=D:\ad"
set "ANDROID_SDK_ROOT=D:\ad"
set "GRADLE_USER_HOME=D:\Android\.gradle"

echo [1/7] 正在同步版本号并构建网页...
echo.

REM 先回到项目根目录：把 version.json 的版本号同步进 build.gradle
cd /d "%~dp0"
call node build-update.mjs sync
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 版本号同步出错。
    pause
    exit /b 1
)
call npm run build
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 前端构建出错，请把错误截图发给 AI。
    pause
    exit /b 1
)

echo [2/7] L3 正在混淆 JS...
call node obfuscate.mjs
if %ERRORLEVEL% NEQ 0 (
    echo [失败] JS 混淆出错。
    pause
    exit /b 1
)

echo [3/7] 正在同步资源并生成 L2 完整性常量...
call npx cap sync android
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 资源同步出错，请把错误截图发给 AI。
    pause
    exit /b 1
)
call node build-integrity.mjs
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 完整性常量生成出错。
    pause
    exit /b 1
)

cd /d "%~dp0android"
echo [4/7] 正在编译 release 签名包...
call gradlew.bat assembleRelease --no-daemon

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [失败] 构建出错，请把上面的红色错误文字截图发给 AI。
    pause
    exit /b 1
)

echo.
echo [5/7] 构建成功！正在复制 APK 到项目根目录...
copy /Y "app\build\outputs\apk\release\app-release.apk" "..\EPUB编辑器.apk" >nul

REM 生成在线更新清单 publish/update.json 与 publish/EpubEditor.apk
echo [6/7] 正在生成在线更新清单并验证签名...
cd /d "%~dp0"
call node build-update.mjs publish
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 更新清单生成出错。
    pause
    exit /b 1
)

REM Auto upload APK to Gitee fixed-tag Release (ASCII, no GOTO: broken under chcp 65001)
echo [7/7] Uploading APK to Gitee fixed Release...
if not exist ".gitee-token" (
    echo [WARN] .gitee-token missing, skipped. Run UploadGitee bat manually.
) else (
    call node publish-gitee.mjs
    if errorlevel 1 (
        echo [WARN] Gitee upload or SHA check failed. Run UploadGitee bat manually.
    ) else (
        echo [OK] APK uploaded, fixed URL SHA verified.
    )
)

echo.
echo ============================================
echo   BUILD DONE
echo   Release APK: %~dp0publish\EpubEditor.apk
echo   Manifest:    %~dp0publish\update.json
echo   Gitee:       APK auto-uploaded (fixed URL, no new tag)
echo   Next:        upload publish\update.json to PythonAnywhere ~/epub_update/
echo ============================================
echo.
pause
