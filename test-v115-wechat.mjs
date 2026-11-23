// V1.15 公众号排版引擎单测
import { buildWechatHtml, WECHAT_THEMES } from './src/wechat.js'

let pass = 0, fail = 0
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS:', name) }
  else { fail++; console.log('FAIL:', name, detail) }
}

const sample = `# 我的标题

开头一段 **加粗** 和 *斜体*，还有 \`代码\` 与 [链接](https://example.com)。

## 二级标题

> 这是一段引用
> 第二行

- 列表一
- 列表二

1. 第一
2. 第二

---

⟦IMG:封面图.png⟧

普通段落⟦IMG:插图.jpg⟧内嵌图片。

\`\`\`
const a = 1
\`\`\`
`

const one = buildWechatHtml({ title: '文章标题', content: sample, theme: 'mono', fontSize: 16, lineHeight: 1.75 })

check('返回 html / imageList / plainText', !!one.html && Array.isArray(one.imageList) && typeof one.plainText === 'string')
check('无 class / id 属性', !/\s(class|id)=/i.test(one.html))
check('无 style 标签 / link / script', !/<style|<link|<script/i.test(one.html))
check('无 position / float / transform / animation', !/(position\s*:|float\s*:|transform\s*:|animation\s*:)/i.test(one.html))
check('无事件属性', !/on(click|load|error|mouseover)\s*=/i.test(one.html))
check('标题带下划线分隔', one.html.includes('border-bottom:2px solid'))
check('二级标题带左边框', one.html.includes('border-left:4px solid'))
check('引用块存在', one.html.includes('<blockquote') && one.html.includes('这是一段引用'))
check('代码块存在', one.html.includes('<pre') && one.html.includes('const a = 1'))
check('加粗斜体代码链接都在', one.html.includes('<strong') && one.html.includes('<em') && one.html.includes('<code') && one.html.includes('<a href="https://example.com"'))
check('无序与有序列表都在', one.html.includes('<ul') && one.html.includes('<ol'))
check('分隔线存在', one.html.includes('border-top:1px solid'))
check('行内样式含字号行高', one.html.includes('font-size:16px') && one.html.includes('line-height:1.75'))
check('图片清单两张且去重', one.imageList.length === 2 && one.imageList[0] === '封面图.png' && one.imageList[1] === '插图.jpg', JSON.stringify(one.imageList))
check('正文图片替换为编号占位', one.html.includes('【图1｜封面图.png】') && one.html.includes('【图2｜插图.jpg】'))
check('占位块不在 p 内', !/<p[^>]*>【图/.test(one.html))
check('纯文本去掉 Markdown 记号', !one.plainText.includes('**') && !one.plainText.includes('⟦IMG:'))
check('纯文本含正文且降级为【图N】', one.plainText.includes('开头一段') && one.plainText.includes('【图1】') && !one.plainText.includes('【图1｜封面图.png】'))
check('正文标题默认不放', !one.html.includes('文章标题'))

// EPUB 卷章标记 → 公众号标题块
const struct = buildWechatHtml({
  title: '文章标题',
  content: '⟦VOL:卷一⟧\n\n⟦CH:第一章⟧\n\n正文一段\n\n段中⟦CH:第二章⟧后面',
  includeTitle: true,
})
check('VOL 转居中卷标题', struct.html.includes('letter-spacing:2px') && struct.html.includes('卷一'))
check('CH 转左边框小标题', struct.html.includes('border-left:4px solid') && struct.html.includes('第一章'))
check('卷章标记不原样残留', !struct.html.includes('⟦CH:') && !struct.html.includes('⟦VOL:'))
check('行内卷章标记也拆成标题', struct.html.includes('第二章') && !struct.html.includes('段中⟦'))
check('标题开关打开后正文含标题', struct.html.includes('文章标题') && /font-size:24px/.test(struct.html))
check('纯文本兜底含卷章文字且无占位符', struct.plainText.includes('卷一') && struct.plainText.includes('第一章') && !struct.plainText.includes('__STRUCT_'))

const unnamed = buildWechatHtml({ content: '⟦VOL:⟧\n\n⟦CH:⟧' })
check('空卷章标题有兜底文案', unnamed.html.includes('未命名卷') && unnamed.html.includes('未命名章节'))
const evilStruct = buildWechatHtml({ content: '⟦CH:<script>x</script>⟧' })
check('卷章标题转义', !evilStruct.html.includes('<script>') && evilStruct.html.includes('&lt;script&gt;'))

// 三套主题
for (const key of Object.keys(WECHAT_THEMES)) {
  const r = buildWechatHtml({ title: 'T', content: '# H\n\n正文', theme: key })
  check(`主题 ${key} 生效`, r.themeName === WECHAT_THEMES[key].name && r.html.includes(WECHAT_THEMES[key].accent))
}

// 字号行距钳制
const tiny = buildWechatHtml({ content: '第一行\n第二行', fontSize: 1, lineHeight: 0.5 })
check('字号行距被钳制到安全区间', /font-size:13px/.test(tiny.html) && /line-height:1\.4/.test(tiny.html))

// 恶意输入转义
const evil = buildWechatHtml({ title: '<script>x</script>', content: '<img onerror=alert(1)> [x](javascript:alert(1))', includeTitle: true })
check('HTML 标签被转义', !evil.html.includes('<script>') && evil.html.includes('&lt;script&gt;'))
check('javascript: 链接被清空', !evil.html.includes('href="javascript:'))

// 空内容
const empty = buildWechatHtml({})
check('空输入不报错', empty.html.length > 0 && empty.imageList.length === 0)

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exit(fail ? 1 : 0)
