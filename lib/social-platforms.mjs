export const platforms = {
  tieba: {
    label: '贴吧', scope: '回帖', credential: 'DSHW_TIEBA_BDUSS', cookie: 'BDUSS',
    identityUrl: 'https://tieba.baidu.com/dc/common/tbs',
    identity: payload => Number(payload?.is_login) === 1 ? { uid: '', nickname: '' } : null,
    feed: 'https://tieba.baidu.com/hottopic/browse/topicList',
    rows: payload => payload.data?.bang_topic?.topic_list,
    item(row) {
      const id = String(row.topic_id)
      if (!/^\d+$/.test(id)) return null
      return { id, title: row.topic_name, description: row.topic_desc || row.abstract, author: '',
        url: 'https://tieba.baidu.com/hottopic/browse/hottopic?topic_id=' + id + '&topic_name=' + encodeURIComponent(row.topic_name || '') }
    },
  },
  bili: {
    label: 'B 站', scope: '视频评论', credential: 'DSHW_BILI_SESSDATA', cookie: 'SESSDATA',
    identityUrl: 'https://api.bilibili.com/x/web-interface/nav',
    identity: payload => payload?.code === 0 && payload.data?.isLogin && payload.data.mid
      ? { uid: String(payload.data.mid), nickname: String(payload.data.uname || '') } : null,
    feed: 'https://api.bilibili.com/x/web-interface/popular?pn=1&ps=10',
    rows: payload => payload.code === 0 ? payload.data?.list : null,
    item(row) {
      const id = String(row.bvid)
      if (!/^BV[A-Za-z0-9]{10}$/.test(id)) return null
      return { id, title: row.title, description: row.desc, author: String(row.owner?.name || ''), url: 'https://www.bilibili.com/video/' + id + '/' }
    },
  },
}
