import { createHash } from 'node:crypto'
import { ProfileError } from './whale-profile.mjs'
import { contextLimits } from './chat-context.mjs'

export function initializeHistory(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS private_turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, request TEXT NOT NULL,
    at INTEGER NOT NULL, question TEXT, answer TEXT, contextual INTEGER DEFAULT 0,
    UNIQUE(thread, request));
    CREATE INDEX IF NOT EXISTS private_page ON private_turns(thread,id);
    CREATE UNIQUE INDEX IF NOT EXISTS private_pending ON private_turns(thread) WHERE answer IS NULL;`)
}

// Only the originating browser has the random thread token. Keep its digest in SQLite.
export async function privateTurn(db, body, turn, now = Date.now) {
  if (!/^[a-f0-9]{64}$/.test(body.thread) || typeof body.thread !== 'string') throw new ProfileError('会话标识无效')
  const thread = createHash('sha256').update(body.thread).digest('hex')
  if (body.action === 'history') {
    const before = body.before ?? Number.MAX_SAFE_INTEGER
    if (!Number.isSafeInteger(before) || before < 1) throw new ProfileError('历史页码无效')
    const rows = db.prepare('SELECT id, at, question, answer FROM private_turns WHERE thread=? AND id<? AND answer IS NOT NULL ORDER BY id DESC LIMIT 31').all(thread, before)
    const pending = Boolean(db.prepare('SELECT 1 FROM private_turns WHERE thread=? AND answer IS NULL AND at>=?').get(thread, now() - 300000))
    return { more: rows.length > 30, pending, turns: rows.slice(0, 30).reverse().map(row => ({ ...row, answer: JSON.parse(row.answer) })) }
  }
  if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > 1200 ||
      typeof body.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(body.requestId)) throw new ProfileError('消息或发送标识无效')
  const request = body.requestId
  const time = now()
  db.prepare('DELETE FROM private_turns WHERE thread=? AND answer IS NULL AND at<?').run(thread, time - 300000)
  const replay = db.prepare('SELECT answer FROM private_turns WHERE thread=? AND request=?').get(thread, request)
  if (replay?.answer) return JSON.parse(replay.answer)
  const reservation = db.prepare('INSERT OR IGNORE INTO private_turns(thread,request,at) VALUES(?,?,?)').run(thread, request, time)
  if (!reservation.changes) throw new ProfileError('这段对话正在回复，请稍后再发。', 409)
  try {
    const history = db.prepare('SELECT question, answer FROM private_turns WHERE thread=? AND contextual=1 ORDER BY id DESC LIMIT ?').all(thread, contextLimits.private.turns).reverse()
      .flatMap(row => {
        const answer = JSON.parse(row.answer)
        const sources = (answer.sources || []).slice(0, 6).map(source => source.url)
        const content = sources.length ? answer.text + '\n以上条目的来源：\n' + sources.join('\n') : answer.text
        return [{ role: 'user', content: row.question }, { role: 'assistant', content }]
      })
    const answer = await turn({ message: body.message, history })
    const question = answer.omitFromHistory ? '账号与连接' : answer.localOnly ? 'QQ 群权限' : body.message.trim()
    db.prepare('UPDATE private_turns SET question=?, answer=?, contextual=? WHERE id=?').run(question, JSON.stringify(answer),
      Number(!answer.localOnly && !answer.omitFromHistory), reservation.lastInsertRowid)
    db.prepare('DELETE FROM private_turns WHERE thread=? AND id <= (SELECT id FROM private_turns WHERE thread=? ORDER BY id DESC LIMIT 1 OFFSET 5000)').run(thread, thread)
    return answer
  } catch (err) {
    db.prepare('DELETE FROM private_turns WHERE id=? AND answer IS NULL').run(reservation.lastInsertRowid)
    throw err
  }
}
