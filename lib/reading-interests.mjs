const day = 86400000
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const stop = new Set('这个 那个 我们 你们 他们 一起 一个 不是 如何 怎么 什么 为什么 这些 那些 我想 还是 可以 就是 真的 今天 自己 觉得 大家 发布 分享 视频 有没有 时候 已经 关于 推荐 最新 第一期 第一 挑战'.split(' '))
export const forums = ['天文', '摄影', '音乐', '编程', '美食', '动漫', '历史', '骑行', '读书', '数码']
const aliases = { 天文: '星云 星际 星空 望远镜 航天 宇宙', 摄影: '相机 镜头 拍照', 音乐: '吉他 钢琴 乐器 乐队', 编程: '代码 软件 程序 python rust', 美食: '烹饪 食谱 做饭', 动漫: '动画 漫画 二次元', 骑行: '自行车 单车', 读书: '小说 文学 阅读', 数码: '硬件 科技 手机' }

function terms(row) {
  const words = new Set(row.topic ? [row.topic.toLowerCase()] : [])
  const title = row.title.toLowerCase()
  for (const [topic, related] of Object.entries(aliases)) {
    if ([topic, ...related.split(' ')].some(word => title.includes(word))) words.add(topic)
  }
  for (const { segment, isWordLike } of segmenter.segment(title)) {
    if (isWordLike && segment.length >= 2 && segment.length <= 18 && !stop.has(segment) && !/^\d+$/.test(segment)) words.add(segment)
    if (words.size >= 12) break
  }
  return words
}

export function readingInterests(platform, explicit, manual, discoveries, now = Date.now()) {
  const weights = new Map(), seen = new Set(), seeds = [], visitedForums = new Set(forums)
  for (const [rows, strength] of [[manual, 4], [discoveries, 1]]) {
    for (const row of rows.filter(r => r.platform === platform).slice(0, 250)) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      const age = Math.max(0, now - row.at)
      if (age > 90 * day) continue
      const weight = strength * 2 ** (-age / (14 * day))
      if (platform === 'tieba' && row.topic) visitedForums.add(row.topic.toLowerCase())
      for (const term of terms(row)) weights.set(term, (weights.get(term) || 0) + weight)
      if (/^BV[a-zA-Z0-9]{10}$/.test(row.id)) seeds.push({ id: row.id, weight, at: row.at })
    }
  }
  const learned = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 24)
  const pinned = explicit.toLowerCase().split(/[,，、\n]/u).map(s => s.trim()).filter(Boolean)
  function score(item) {
    const text = [item.title, item.description, item.topic].join(' ').toLowerCase()
    return pinned.reduce((s, k) => s + (text.includes(k) ? 100 : 0), 0) +
      learned.reduce((s, [term, weight]) => s + (text.includes(term) ? Math.min(8, weight) : 0), 0)
  }
  const preferred = [...new Set([...pinned.map(term => forums.find(f => aliases[f]?.split(' ').includes(term)) || term),
    ...learned.map(([term]) => term).filter(term => visitedForums.has(term))])].filter(s => s.length <= 24)
  return { learned: learned.slice(0, 8).map(([term]) => term), preferred,
    videos: seeds.sort((a, b) => b.weight - a.weight || b.at - a.at).slice(0, 6).map(s => s.id),
    rank: items => [...items].sort((a, b) => Number(seen.has(a.id)) - Number(seen.has(b.id)) || score(b) - score(a)) }
}
