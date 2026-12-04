export const platforms = {
  tieba: {
    label: '贴吧', scope: '回帖', credential: 'DSHW_TIEBA_BDUSS', cookie: 'BDUSS',
    identityUrl: 'https://tieba.baidu.com/dc/common/tbs',
    identity: payload => Number(payload?.is_login) === 1 ? { uid: '', nickname: '' } : null,
    loggedOut: payload => [0,'0',false].includes(payload?.is_login),
    rows: payload => payload.data?.thread_list,
    item(row, payload) {
      const id = String(row.tid || row.id)
      if (!/^[1-9]\d*$/.test(id) || Number(row.is_top) === 1) return null
      return { id, title: row.title, description: Array.isArray(row.abstract) ? row.abstract.map(p => p.text || '').join(' ') : '',
        topic: String(payload.data?.forum?.name || ''), author: String(row.author?.name || ''), url: 'https://tieba.baidu.com/p/' + id }
    },
  },
  bili: {
    label: 'B 站', scope: '视频评论', credential: 'DSHW_BILI_SESSDATA', cookie: 'SESSDATA',
    identityUrl: 'https://api.bilibili.com/x/web-interface/nav',
    identity: payload => payload?.code === 0 && payload.data?.isLogin && payload.data.mid
      ? { uid: String(payload.data.mid), nickname: String(payload.data.uname || '') } : null,
    loggedOut: payload => payload?.code===-101 || (payload?.code===0 && payload.data?.isLogin===false),
    rows: payload => payload.code === 0 ? (Array.isArray(payload.data) ? payload.data : payload.data?.item) : null,
    item(row) {
      const id = String(row.bvid)
      if (!/^BV[A-Za-z0-9]{10}$/.test(id) || (row.goto && row.goto !== 'av') || row.business_info?.ad_info) return null
      return { id, title: row.title, description: row.desc, topic: String(row.tname || ''), author: String(row.owner?.name || ''), url: 'https://www.bilibili.com/video/' + id + '/' }
    },
  },
}
