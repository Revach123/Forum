// functions/api/forum.js
// API של הפורום (דף הנחיתה של האתר, index.html). הנתונים ב-env.DB (טבלאות bretler_*), נוצרות אוטומטית בקריאה הראשונה.
// אין חשבונות: כל כותב מקבל "מפתח כותב" אקראי (נשמר בדפדפן שלו) שמאפשר לו לערוך/למחוק את הודעותיו.
// ניהול (נעיצה, נעילה, מחיקה, פורומים, הוראות לסוכן) - עם קוד ניהול נפרד של הפורום (לא קוד הדשבורד), שנשלח בשדה admin_key.
// הקוד נשמר כ-hash בטבלה bretler_config (ניתן לשינוי מדף הניהול); עד שמשנים - תקף הקוד ההתחלתי (ADMIN_HASH_DEFAULT).
// סוכן הפיתוח (משימה מתוזמנת של Claude Code) קורא את ההוראות ומעדכן סטטוס עם agent_key (AGENT_HASH, או env.BRETLER_AGENT_KEY).
//
//   GET  /api/forum?op=forums                              -> { forums:[{id,name,desc,icon,threads,posts,last}] , stats }
//   GET  /api/forum?op=threads&forum=&q=&sort=&page=        -> { threads:[...], total, page, pages }
//   GET  /api/forum?op=thread&id=                           -> { thread, posts:[...] }
//   GET  /api/forum?op=tags&forum=                          -> { tags:[{tag,n}], suggested:[...] }
//   GET  /api/forum?op=search&q=&mode=all|any|phrase&in=all|title|body&author=&forum=&tag=&page=
//        -> { results:[{post_id, thread_id, title, forum, author, created_at, body}], total, page, pages, terms }
//   GET  /api/forum?op=export[&fmt=js]                    -> כל התוכן לעותק לא מקוון (offline/)
//   POST /api/forum  { op:'new_thread', forum, title, body, tags:[...] }       (הכותב = המשתמש המחובר)
//   POST /api/forum  { op:'reply', thread_id, body, quote_id? }
//   POST /api/forum  { op:'edit', post_id, body, title?, tags?, admin_key? }
//   POST /api/forum  { op:'delete', post_id, admin_key? }
//   POST /api/forum  { op:'thanks', post_id }
// כניסה: רק משתמשים מורשים (טבלה bretler_users, מנוהלת מדף הניהול), עם קוד חד-פעמי שנשלח למייל. אחרי הכניסה הדפדפן
// שומר אסימון (נשלח בכותרת X-Bretler-Session בכל בקשה), תקף SESSION_DAYS ומתחדש בשימוש - אין צורך בקוד בכל כניסה.
// מנהל (קוד ניהול, בכותרת X-Bretler-Admin או בשדה admin_key) נכנס לדף הניהול גם בלי משתמש - כדי להוסיף את המורשים.
//   POST /api/forum  { op:'login_request', email }            -> { ok:true }  (נשלח קוד, אם הכתובת מורשית)
//   POST /api/forum  { op:'login_verify', email, code }        -> { ok:true, token, user }
//   POST /api/forum  { op:'me' } / { op:'logout' } / { op:'export_key' } (מפתח קריאה לעותק הלא מקוון; GET op=export&xk=)
//   POST /api/forum  { op:'users_list' | 'user_save' {email, name, active} | 'user_delete' {email}, admin_key }
//   POST /api/forum  { op:'mod', thread_id, action:'pin'|'unpin'|'lock'|'unlock'|'delete'|'move'|'tags'|'rename', forum?, tags?, title?, admin_key }
//   GET  /api/forum?op=texts                                 -> { texts, defaults }  (פתוח לכולם)
//   POST /api/forum  { op:'texts_save', texts:{...}, admin_key }
//   POST /api/forum  { op:'import_url', url, force?, admin_key }        (ייבוא חד-פעמי מ-op=export של פורום אחר)
//   POST /api/forum  { op:'admin_check', admin_key }
//   POST /api/forum  { op:'admin_change_code', admin_key, new_code }
//   POST /api/forum  { op:'agent_list', admin_key }                                -> { tasks:[...] }
//   POST /api/forum  { op:'agent_add', title, body, mode:'review'|'publish', admin_key }
//   POST /api/forum  { op:'agent_action', id, action:'approve'|'cancel'|'retry'|'delete'|'reply', text?, admin_key }
//   POST /api/forum  { op:'agent_next', agent_key }                                -> { tasks:[...] }  (pending / approved)
//   POST /api/forum  { op:'agent_update', id, status, text?, kind?:'note'|'question'|'report', progress?, percent?, branch?, commit?, agent_key }
//   POST /api/forum  { op:'forum_save', id?, name, desc, icon, admin_key }      (בלי id = פורום חדש)
//   POST /api/forum  { op:'forum_order', ids:[...], admin_key }
//   POST /api/forum  { op:'forum_delete', id, move_to?, admin_key }            (בלי move_to = הדיונים נמחקים)
//   POST /api/forum?op=upload&name=<שם הקובץ>   (גוף הבקשה = תוכן הקובץ)          -> { ok, file:{ token, name, size, type } }
//   GET  /api/forum?op=file&f=<token>[&dl=1]                                     -> תוכן הקובץ
//        קבצים מצורפים נשמרים ב-D1 (bretler_files + bretler_file_chunks, בחלקים של 1MB). בהודעה: {{קובץ:token|שם}}
// מנהל יכול לערוך/למחוק כל הודעה, בלי הגבלת זמן.


// פורומי ברירת מחדל - נטענים לטבלה bretler_forums בפעם הראשונה; אחר כך מנוהלים מדף הניהול (#/admin)
import { sendViaScript } from './_shared/mailer.js';

const DEFAULT_FORUMS = [
  { id: 'beit-midrash', name: 'בית המדרש',        icon: '📖', desc: 'עיון בסוגיות הש"ס, חידושים והערות' },
  { id: 'halacha',      name: 'הלכה ועיון',        icon: '⚖️', desc: 'דיונים בהלכה מתוך המקורות - לא להלכה למעשה' },
  { id: 'tanach',       name: 'תנ"ך ופרשת השבוע', icon: '📜', desc: 'פשט, דרש ודברי תורה על הפרשה' },
  { id: 'sfarim',       name: 'ספרים ומקורות',     icon: '📚', desc: 'חיפוש מראי מקומות, ספרים חדשים והמלצות' },
  { id: 'general',      name: 'כללי',              icon: '💬', desc: 'שאלות, בירורים ודיונים שאינם בפורומים האחרים' },
  { id: 'site',         name: 'הצעות ומשוב',       icon: '🛠️', desc: 'הערות על הפורום ובקשות לשיפור' },
];

async function loadForums(db) {
  const { results } = await db.prepare('SELECT id, name, icon, description AS "desc", sort FROM bretler_forums ORDER BY sort, rowid').all();
  return results;
}

// נושאים מוצעים לסיווג דיון (אפשר גם נושא חופשי)
const SUGGESTED_TAGS = [
  'זרעים', 'מועד', 'נשים', 'נזיקין', 'קדשים', 'טהרות',
  'שבת', 'ברכות', 'תפילה', 'כשרות', 'ממונות', 'ריבית והיתר עסקה',
  'מועדים', 'פרשת השבוע', 'נביאים', 'כתובים', 'רמב"ם', 'שולחן ערוך',
  'מראה מקום', 'חידוש', 'קושיא', 'בירור',
];
const MAX_TAGS = 5;
const TAG_LEN = 24;
function cleanTags(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[,،\n]/);
  const out = [];
  for (const x of arr) {
    const t = String(x || '').replace(/[#<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, TAG_LEN);
    if (t.length >= 2 && !out.includes(t)) out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}
async function setTags(db, tid, tags) {
  await db.prepare('DELETE FROM bretler_tags WHERE thread_id = ?').bind(tid).run();
  if (tags.length) await db.batch(tags.map((t) => db.prepare('INSERT OR IGNORE INTO bretler_tags (thread_id, tag) VALUES (?, ?)').bind(tid, t)));
}
async function tagsFor(db, ids) {
  const m = new Map();
  if (!ids.length) return m;
  const { results } = await db.prepare(`SELECT thread_id, tag FROM bretler_tags WHERE thread_id IN (${ids.map(() => '?').join(',')}) ORDER BY rowid`).bind(...ids).all();
  for (const r of results) { if (!m.has(r.thread_id)) m.set(r.thread_id, []); m.get(r.thread_id).push(r.tag); }
  return m;
}
// LIKE עם תווים מיוחדים מוגנים
const likeEsc = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

const ADMIN_HASH_DEFAULT = '39747c4a7e6f703bae09ef2e4630a87fb7b059b91dbe1f22d42a995f674610d8'; // sha256('bretler-admin:' + קוד)
const AGENT_HASH = '292f09870fe678dbf95d69ad0a6d65ad7bb9ce8e8e78b374e1c2f28a06affb5e';          // sha256('bretler-agent:' + מפתח)
const FAIL_WINDOW = 15 * 60, FAIL_MAX = 5;        // ניסיונות קוד שגויים לכל IP
const FAIL_GLOBAL = 30;                           // ניסיונות שגויים מכל הכתובות יחד - הגנה על קוד קצר (4 ספרות) מניחוש מהרבה כתובות
// סטטוסים של הוראה לסוכן
const AGENT_STATUS = ['pending', 'working', 'review', 'approved', 'done', 'needs_info', 'failed', 'cancelled'];

const SESSION_DAYS = 180;            // הדפדפן זוכר את הכניסה חצי שנה, ומתחדש בכל שימוש
const CODE_MINUTES = 10, CODE_TRIES = 5, CODE_PER_EMAIL = 3, CODE_PER_IP = 10;
const OPEN_OPS = new Set(['login_request', 'login_verify', 'agent_next', 'agent_update', 'admin_check']); // בלי כניסה

const PAGE_SIZE = 25;
const LIMITS = { title: 140, body: 20000, author: 40 };
const WRITE_WINDOW = 60;      // שניות
const WRITE_MAX = 6;          // הודעות לכל IP בחלון
const EDIT_MINUTES = 60 * 24; // כותב יכול לערוך/למחוק את הודעתו עד יממה

// ── קבצים מצורפים ──
const FILE_MAX = 5 * 1024 * 1024;          // גודל קובץ מרבי
const FILE_CHUNK = 1000 * 1000;            // D1 מגביל ערך יחיד ל-2MB
const FILE_TOTAL_MAX = 400 * 1024 * 1024;  // סך כל הקבצים במסד
const FILE_WINDOW = 3600, FILE_RATE = 30;  // העלאות לכל IP בשעה
// סיומות מותרות -> סוג התוכן שיישלח. רק תמונות מוצגות בדפדפן; כל השאר יורד כקובץ (אף פעם לא HTML / SVG / JS)
const FILE_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', zip: 'application/zip',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4',
};
const INLINE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'mp3', 'm4a', 'mp4']);
const extOf = (n) => (String(n).toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const clip = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n);

async function sha(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let _ready = false;
async function ensure(db) {
  if (_ready) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      forum TEXT NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      last_author TEXT,
      last_post_id INTEGER,
      replies INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL,
      author TEXT NOT NULL,
      author_hash TEXT NOT NULL,
      body TEXT NOT NULL,
      quote_id INTEGER,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      thanks INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0,
      ip_hash TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_thanks (
      post_id INTEGER NOT NULL, voter TEXT NOT NULL, PRIMARY KEY (post_id, voter))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_forums (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT, description TEXT, sort INTEGER NOT NULL DEFAULT 0)`),
    db.prepare('CREATE TABLE IF NOT EXISTS bretler_config (key TEXT PRIMARY KEY, value TEXT)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_users (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL, last_login INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_login_codes (
      email TEXT NOT NULL, code_hash TEXT NOT NULL, ip_hash TEXT, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_sessions (
      token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, ua TEXT)`),
    db.prepare('CREATE TABLE IF NOT EXISTS bretler_fails (ip_hash TEXT NOT NULL, at INTEGER NOT NULL)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_agent_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'review',
      status TEXT NOT NULL DEFAULT 'pending',
      messages TEXT NOT NULL DEFAULT '[]',
      branch TEXT, commit_sha TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_tags (
      thread_id INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (thread_id, tag))`),
    db.prepare('CREATE INDEX IF NOT EXISTS bretler_tags_tag ON bretler_tags (tag)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, name TEXT NOT NULL, ext TEXT NOT NULL,
      size INTEGER NOT NULL, chunks INTEGER NOT NULL, created_at INTEGER NOT NULL, ip_hash TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS bretler_file_chunks (
      file_id INTEGER NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file_id, n))`),
    db.prepare('CREATE INDEX IF NOT EXISTS bretler_files_ip ON bretler_files (ip_hash, created_at)'),
    db.prepare('CREATE INDEX IF NOT EXISTS bretler_threads_forum ON bretler_threads (forum, deleted, pinned, last_at)'),
    db.prepare('CREATE INDEX IF NOT EXISTS bretler_posts_thread ON bretler_posts (thread_id, id)'),
    db.prepare('CREATE INDEX IF NOT EXISTS bretler_posts_ip ON bretler_posts (ip_hash, created_at)'),
  ]);
  const ucols = (await db.prepare('PRAGMA table_info(bretler_users)').all()).results.map((x) => x.name);
  if (!ucols.includes('export_key')) await db.prepare('ALTER TABLE bretler_users ADD COLUMN export_key TEXT').run();
  const acols = (await db.prepare('PRAGMA table_info(bretler_agent_tasks)').all()).results.map((x) => x.name);
  if (!acols.includes('progress')) await db.prepare('ALTER TABLE bretler_agent_tasks ADD COLUMN progress TEXT').run();
  if (!acols.includes('percent')) await db.prepare('ALTER TABLE bretler_agent_tasks ADD COLUMN percent INTEGER').run();
  const c = await db.prepare('SELECT COUNT(*) n FROM bretler_forums').first();
  if (!c?.n) await db.batch(DEFAULT_FORUMS.map((f, i) => db.prepare(
    'INSERT OR IGNORE INTO bretler_forums (id, name, icon, description, sort) VALUES (?, ?, ?, ?, ?)').bind(f.id, f.name, f.icon, f.desc, (i + 1) * 10)));
  _ready = true;
}

const now = () => Math.floor(Date.now() / 1000);

async function tooManyFails(db, ipHash, kind = 'admin') {
  const r = await db.prepare('SELECT COUNT(*) n FROM bretler_fails WHERE ip_hash = ? AND at > ?').bind(ipHash, now() - FAIL_WINDOW).first();
  if ((r?.n || 0) >= FAIL_MAX) return true;
  if (kind !== 'admin') return false;           // המגבלה הכללית לא חוסמת את הסוכן (מפתח ארוך)
  const g = await db.prepare('SELECT COUNT(*) n FROM bretler_fails WHERE at > ?').bind(now() - FAIL_WINDOW).first();
  return (g?.n || 0) >= FAIL_GLOBAL;
}
// בדיקת קוד ניהול / מפתח סוכן, עם חסימה אחרי ניסיונות שגויים רבים
async function checkCode(db, kind, code, ipHash, env) {
  if (!code || await tooManyFails(db, ipHash, kind)) return false;
  let ok;
  if (kind === 'admin') {
    const row = await db.prepare("SELECT value FROM bretler_config WHERE key = 'admin_hash'").first();
    ok = (await sha('bretler-admin:' + code)) === (row?.value || ADMIN_HASH_DEFAULT);
  } else {
    ok = (await sha('bretler-agent:' + code)) === AGENT_HASH || (!!env.BRETLER_AGENT_KEY && code === env.BRETLER_AGENT_KEY);
  }
  if (!ok) {
    await db.prepare('INSERT INTO bretler_fails (ip_hash, at) VALUES (?, ?)').bind(ipHash, now()).run();
    await db.prepare('DELETE FROM bretler_fails WHERE at < ?').bind(now() - FAIL_WINDOW).run();
  }
  return ok;
}
const normEmail = (e) => String(e || '').trim().toLowerCase().replace(/[\u200e\u200f\u202a-\u202e<>\s]/g, '');
const isEmail = (e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e);
function rndToken(bytes = 32) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); }
// המשתמש של הבקשה (לפי אסימון הכניסה), או null. מאריך את תוקף הכניסה פעם ביום.
async function sessionUser(db, request) {
  const tok = request.headers.get('X-Bretler-Session') || '';
  if (tok.length < 32) return null;
  const th = await sha('session:' + tok);
  const r = await db.prepare(`SELECT s.token_hash, s.expires_at, s.last_seen, u.email, u.name FROM bretler_sessions s
    JOIN bretler_users u ON u.email = s.email AND u.active = 1 WHERE s.token_hash = ?`).bind(th).first();
  if (!r || r.expires_at < now()) return null;
  if (now() - r.last_seen > 86400)
    await db.prepare('UPDATE bretler_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').bind(now(), now() + SESSION_DAYS * 86400, th).run();
  return { email: r.email, name: r.name, token_hash: th };
}
// טקסטים של האתר (שם, כותרת משנה, הודעת פתיחה, כניסה, שורת תחתית) - ניתנים לעריכה מדף הניהול (#/admin/texts).
// נשמרים ב-bretler_config בשם 'texts' (JSON); שדה ריק = ברירת המחדל שכאן.
const TEXT_DEFAULTS = {
  site_name: 'פורום כשרות בשוק ההון',
  site_sub: 'עיון הלכתי בענייני השקעות וחיסכון',
  welcome_title: 'ברוכים הבאים',
  welcome_sub: 'לפורום הלכה בנושאים הקשורים לכשרות בשוק ההון',
  welcome_body: 'הפורום נועד ללימוד ולעיון משותף בשאלות ההלכתיות העולות בעולם החיסכון וההשקעות: ריבית והיתר עסקא, השקעה במניות ובאגרות חוב, קרנות נאמנות וקרנות סל, קופות גמל, קרנות השתלמות ופנסיה, ושמירת שבת וכשרות בפעילות החברות.\n\nמטרתנו להעמיק יחד בסוגיות, לברר את הדברים מתוך המקורות, ולסייע זה לזה להתנהל בממון בדרך התורה.\n\n- נכתוב בשפה נקייה ומכובדת, ונשמור על כבודו של כל משתתף ועל כבוד תלמידי החכמים.\n- נביא מקורות במדויק, ונבחין בין דברים מבוררים לבין סברא והשערה.\n- לא נפרסם פרטים אישיים, ולא נכתוב דברים שיש בהם לשון הרע או רכילות.',
  welcome_note: 'הדברים הנכתבים בפורום הם לעיון וללימוד בלבד, ואינם הוראה למעשה. בכל שאלה למעשה יש לפנות לרב מוסמך.',
  welcome_sign: 'בברכה,\nהנהלת הפורום',
  login_title: 'כניסה לפורום',
  login_intro: 'הכניסה לפורום מיועדת למשתמשים מורשים בלבד. הקלידו את כתובת המייל, ותקבלו אליה קוד כניסה.',
  footer: 'הדיונים מתפרסמים בשם שברשימת המורשים · ההלכה למעשה - יש לשאול מורה הוראה',
};
const TEXT_MAX = { welcome_body: 6000, welcome_note: 1000, login_intro: 1000, footer: 500 };
async function loadTexts(db) {
  const row = await db.prepare("SELECT value FROM bretler_config WHERE key = 'texts'").first();
  let saved = {}; try { saved = JSON.parse(row?.value || '{}'); } catch {}
  const out = {};
  for (const k of Object.keys(TEXT_DEFAULTS)) out[k] = (typeof saved[k] === 'string' && saved[k].trim()) ? saved[k] : TEXT_DEFAULTS[k];
  return out;
}

function loginMail(name, code, site) {
  site = String(site || '').replace(/[<>&]/g, '');
  const html = `<div style="background:#f4efe4;padding:32px 16px;font-family:Arial,Heebo,sans-serif;direction:rtl;text-align:center">
    <div style="max-width:420px;margin:0 auto;background:#fffdf8;border:1px solid #e4d9c3;border-radius:14px;padding:28px">
    <div style="font-family:Georgia,serif;font-size:24px;font-weight:900;color:#1f3a5f">${site}</div>
    <p style="color:#2b2418;font-size:16px">שלום ${String(name || '').replace(/[<>&]/g, '')},</p>
    <p style="color:#7a6d58;font-size:15px">קוד הכניסה שלך לפורום:</p>
    <div style="font-size:34px;font-weight:700;letter-spacing:8px;color:#b8892b;direction:ltr;margin:10px 0">${code}</div>
    <p style="color:#a3967f;font-size:13px">הקוד תקף ל-${CODE_MINUTES} דקות. אם לא ביקשת להיכנס - אפשר להתעלם מהמייל.</p></div></div>`;
  return { subject: `קוד כניסה ל${site}: ${code}`, html, text: `קוד הכניסה שלך ל${site}: ${code}\nהקוד תקף ל-${CODE_MINUTES} דקות.` };
}

const taskOut = (t) => ({ ...t, messages: JSON.parse(t.messages || '[]') });
// kind: instruction | reply | answer (מנהל) ; note | question | report (סוכן)
async function addMsg(db, id, from, text, fields = {}, kind = '') {
  const t = await db.prepare('SELECT messages FROM bretler_agent_tasks WHERE id = ?').bind(id).first();
  if (!t) return false;
  const msgs = JSON.parse(t.messages || '[]');
  if (text) msgs.push({ from, text: String(text).slice(0, 20000), at: now(), ...(kind ? { kind } : {}) });
  const sets = ['messages = ?', 'updated_at = ?'], args = [JSON.stringify(msgs.slice(-60)), now()];
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k} = ?`); args.push(v); }
  await db.prepare(`UPDATE bretler_agent_tasks SET ${sets.join(', ')} WHERE id = ?`).bind(...args, id).run();
  return true;
}

// ---------- GET ----------
export async function onRequestGet({ request, env }) {
  const db = env.DB;
  try {
    await ensure(db);
    const FORUMS = await loadForums(db);
    const FORUM_IDS = new Set(FORUMS.map((f) => f.id));
    const u = new URL(request.url);
    const op = u.searchParams.get('op') || 'forums';
    // הטקסטים של האתר - פתוחים לכולם (נדרשים כבר במסך הכניסה)
    if (op === 'texts') return json({ ok: true, texts: await loadTexts(db), defaults: TEXT_DEFAULTS });
    let user = await sessionUser(db, request);
    // עותק לא מקוון: סקריפט העדכון בדיסק שולח מפתח קריאה אישי (xk) - מאפשר רק ייצוא, לא כתיבה
    if (!user && op === 'export' && (u.searchParams.get('xk') || '').length >= 32) {
      const r = await db.prepare('SELECT email, name FROM bretler_users WHERE active = 1 AND export_key = ?').bind(u.searchParams.get('xk')).first();
      if (r) user = { email: r.email, name: r.name };
    }
    if (!user) {
      const ak = request.headers.get('X-Bretler-Admin') || '';
      const ipHash = (await sha('bretler:' + (request.headers.get('CF-Connecting-IP') || ''))).slice(0, 24);
      if (!ak || !(await checkCode(db, 'admin', ak, ipHash, env))) return json({ ok: false, error: 'login_required' }, 401);
    }

    if (op === 'file') {
      const f = await db.prepare('SELECT * FROM bretler_files WHERE token = ?').bind(String(u.searchParams.get('f') || '')).first();
      if (!f) return new Response('not found', { status: 404 });
      const { results: parts } = await db.prepare('SELECT data FROM bretler_file_chunks WHERE file_id = ? ORDER BY n').bind(f.id).all();
      const buf = new Uint8Array(f.size);
      let off = 0;
      for (const p of parts) { const b = new Uint8Array(p.data); buf.set(b.subarray(0, Math.min(b.length, f.size - off)), off); off += b.length; }
      const inline = INLINE_EXT.has(f.ext) && u.searchParams.get('dl') !== '1';
      const fname = encodeURIComponent(f.name);
      return new Response(buf, { headers: {
        'Content-Type': FILE_TYPES[f.ext] || 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${fname}`,
        'X-Content-Type-Options': 'nosniff',
        // תוכן קבצים לא מורץ כדף (ה-PDF של Chrome לא נפתח עם sandbox, לכן בלעדיו)
        ...(f.ext === 'pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox" }),
        'Cache-Control': 'public, max-age=31536000, immutable',
      } });
    }

    if (op === 'forums') {
      const { results } = await db.prepare(`
        SELECT t.forum, COUNT(*) AS threads, SUM(t.replies + 1) AS posts, MAX(t.last_at) AS last_at
        FROM bretler_threads t WHERE t.deleted = 0 GROUP BY t.forum`).all();
      const agg = new Map(results.map((r) => [r.forum, r]));
      // הדיון האחרון בכל פורום
      const { results: lasts } = await db.prepare(`
        SELECT t.forum, t.id, t.title, t.last_author, t.last_at FROM bretler_threads t
        JOIN (SELECT forum, MAX(last_at) m FROM bretler_threads WHERE deleted = 0 GROUP BY forum) x
          ON x.forum = t.forum AND x.m = t.last_at
        WHERE t.deleted = 0`).all();
      const lastMap = new Map(lasts.map((r) => [r.forum, r]));
      const forums = FORUMS.map((f) => {
        const a = agg.get(f.id) || {};
        const l = lastMap.get(f.id);
        return { ...f, threads: a.threads || 0, posts: a.posts || 0,
          last: l ? { id: l.id, title: l.title, author: l.last_author, at: l.last_at } : null };
      });
      const st = await db.prepare(`SELECT
          (SELECT COUNT(*) FROM bretler_threads WHERE deleted = 0) AS threads,
          (SELECT COUNT(*) FROM bretler_posts WHERE deleted = 0) AS posts,
          (SELECT COUNT(DISTINCT author_hash) FROM bretler_posts WHERE deleted = 0) AS writers`).first();
      const { results: recent } = await db.prepare(`
        SELECT id, forum, title, last_author, last_at, replies FROM bretler_threads
        WHERE deleted = 0 ORDER BY last_at DESC LIMIT 8`).all();
      return json({ ok: true, forums, stats: st, recent });
    }

    if (op === 'threads') {
      const forum = u.searchParams.get('forum') || '';
      const q = clip(u.searchParams.get('q'), 80);
      const sort = u.searchParams.get('sort') || 'active';
      const tag = clip(u.searchParams.get('tag'), TAG_LEN);
      const page = Math.max(1, parseInt(u.searchParams.get('page') || '1', 10) || 1);
      const where = ['t.deleted = 0'];
      const args = [];
      if (forum) { if (!FORUM_IDS.has(forum)) return json({ ok: false, error: 'no_forum' }, 404); where.push('t.forum = ?'); args.push(forum); }
      if (q) {
        where.push(`(t.title LIKE ? OR EXISTS (SELECT 1 FROM bretler_posts p WHERE p.thread_id = t.id AND p.deleted = 0 AND p.body LIKE ?))`);
        args.push(`%${q}%`, `%${q}%`);
      }
      if (tag) { where.push('EXISTS (SELECT 1 FROM bretler_tags g WHERE g.thread_id = t.id AND g.tag = ?)'); args.push(tag); }
      const order = {
        active: 't.last_at DESC',
        new: 't.created_at DESC',
        replies: 't.replies DESC, t.last_at DESC',
        views: 't.views DESC, t.last_at DESC',
        unanswered: 't.replies ASC, t.created_at DESC',
      }[sort] || 't.last_at DESC';
      const pinFirst = (forum && !q) ? 't.pinned DESC, ' : '';
      const W = where.join(' AND ');
      const tot = await db.prepare(`SELECT COUNT(*) AS n FROM bretler_threads t WHERE ${W}`).bind(...args).first();
      const total = tot?.n || 0;
      const { results } = await db.prepare(`
        SELECT t.*, (SELECT substr(p.body, 1, 220) FROM bretler_posts p WHERE p.thread_id = t.id AND p.deleted = 0 ORDER BY p.id LIMIT 1) AS snippet
        FROM bretler_threads t WHERE ${W}
        ORDER BY ${pinFirst}${order} LIMIT ? OFFSET ?`).bind(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE).all();
      const tm = await tagsFor(db, results.map((r) => r.id));
      for (const r of results) r.tags = tm.get(r.id) || [];
      return json({ ok: true, threads: results, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), forum: FORUMS.find((f) => f.id === forum) || null });
    }

    if (op === 'thread') {
      const id = parseInt(u.searchParams.get('id') || '0', 10);
      const thread = await db.prepare('SELECT * FROM bretler_threads WHERE id = ? AND deleted = 0').bind(id).first();
      if (!thread) return json({ ok: false, error: 'not_found' }, 404);
      if (u.searchParams.get('view') !== '0') await db.prepare('UPDATE bretler_threads SET views = views + 1 WHERE id = ?').bind(id).run();
      const { results } = await db.prepare(`
        SELECT id, author, author_hash, body, quote_id, created_at, edited_at, thanks, deleted
        FROM bretler_posts WHERE thread_id = ? ORDER BY id`).bind(id).all();
      // מספר ההודעות של כל כותב (לתגית "ותק")
      const hashes = [...new Set(results.map((p) => p.author_hash))];
      const counts = new Map();
      if (hashes.length) {
        const { results: c } = await db.prepare(
          `SELECT author_hash, COUNT(*) n FROM bretler_posts WHERE deleted = 0 AND author_hash IN (${hashes.map(() => '?').join(',')}) GROUP BY author_hash`)
          .bind(...hashes).all();
        for (const r of c) counts.set(r.author_hash, r.n);
      }
      const posts = results.map((p) => ({
        id: p.id, author: p.author, body: p.deleted ? '' : p.body, deleted: !!p.deleted,
        quote_id: p.quote_id, created_at: p.created_at, edited_at: p.edited_at, thanks: p.thanks,
        uid: p.author_hash.slice(0, 10), author_posts: counts.get(p.author_hash) || 0,
      }));
      const tm = await tagsFor(db, [id]);
      return json({ ok: true, thread: { ...thread, tags: tm.get(id) || [], forum_info: FORUMS.find((f) => f.id === thread.forum) }, posts, forums: FORUMS });
    }

    if (op === 'tags') {
      const forum = u.searchParams.get('forum') || '';
      const { results } = await db.prepare(`
        SELECT g.tag, COUNT(*) n FROM bretler_tags g JOIN bretler_threads t ON t.id = g.thread_id
        WHERE t.deleted = 0 ${forum ? 'AND t.forum = ?' : ''} GROUP BY g.tag ORDER BY n DESC, g.tag LIMIT 60`)
        .bind(...(forum ? [forum] : [])).all();
      return json({ ok: true, tags: results, suggested: SUGGESTED_TAGS });
    }

    if (op === 'search') {
      const q = clip(u.searchParams.get('q'), 120);
      const mode = u.searchParams.get('mode') || 'all';
      const inn = u.searchParams.get('in') || 'all';
      const author = clip(u.searchParams.get('author'), LIMITS.author);
      const forum = u.searchParams.get('forum') || '';
      const tag = clip(u.searchParams.get('tag'), TAG_LEN);
      const since = parseInt(u.searchParams.get('since') || '0', 10) || 0;   // ימים אחורה
      const page = Math.max(1, parseInt(u.searchParams.get('page') || '1', 10) || 1);
      const terms = mode === 'phrase'
        ? (q.replace(/^["״]|["״]$/g, '').trim() ? [q.replace(/^["״]|["״]$/g, '').trim()] : [])
        : [...new Set(q.split(/\s+/).filter((w) => w.length >= 1))].slice(0, 8);
      if (!terms.length && !author && !tag) return json({ ok: false, error: 'no_query' }, 400);
      const where = ['p.deleted = 0', 't.deleted = 0'];
      const args = [];
      if (terms.length) {
        const one = (w) => {
          const v = `%${likeEsc(w)}%`;
          if (inn === 'title') { args.push(v); return "t.title LIKE ? ESCAPE '\\'"; }
          if (inn === 'body') { args.push(v); return "p.body LIKE ? ESCAPE '\\'"; }
          // כותרת הדיון נחשבת חלק מההודעה הראשונה בלבד (שלא כל תגובה בדיון תימצא בגלל הכותרת)
          args.push(v, v); return "(p.body LIKE ? ESCAPE '\\' OR (t.title LIKE ? ESCAPE '\\' AND p.id = (SELECT MIN(id) FROM bretler_posts WHERE thread_id = t.id)))";
        };
        where.push('(' + terms.map(one).join(mode === 'any' ? ' OR ' : ' AND ') + ')');
      }
      // בחיפוש בכותרת בלבד - הודעה אחת (הראשונה) לכל דיון
      if (inn === 'title') where.push('p.id = (SELECT MIN(id) FROM bretler_posts WHERE thread_id = t.id)');
      if (author) { where.push('p.author LIKE ?'); args.push(`%${likeEsc(author)}%`); where[where.length - 1] += " ESCAPE '\\'"; }
      if (forum && FORUM_IDS.has(forum)) { where.push('t.forum = ?'); args.push(forum); }
      if (tag) { where.push('EXISTS (SELECT 1 FROM bretler_tags g WHERE g.thread_id = t.id AND g.tag = ?)'); args.push(tag); }
      if (since > 0) { where.push('p.created_at > ?'); args.push(now() - since * 86400); }
      const W = where.join(' AND ');
      const from = 'FROM bretler_posts p JOIN bretler_threads t ON t.id = p.thread_id';
      const tot = await db.prepare(`SELECT COUNT(*) n ${from} WHERE ${W}`).bind(...args).first();
      const total = tot?.n || 0;
      const { results } = await db.prepare(`
        SELECT p.id AS post_id, p.thread_id, p.author, p.created_at, p.body, p.thanks, t.title, t.forum
        ${from} WHERE ${W} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
        .bind(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE).all();
      const tm = await tagsFor(db, [...new Set(results.map((r) => r.thread_id))]);
      for (const r of results) { r.tags = tm.get(r.thread_id) || []; if (r.body.length > 4000) r.body = r.body.slice(0, 4000); }
      return json({ ok: true, results, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), terms });
    }

    // ייצוא כל התוכן לעותק לא מקוון (דיסק און קי). fmt=js מחזיר קובץ JS שנטען ע"י BRETLER.html שבדיסק.
    if (op === 'export') {
      const { results: threads } = await db.prepare(`SELECT id, forum, title, author, created_at, last_at, replies, pinned, locked
        FROM bretler_threads WHERE deleted = 0 ORDER BY id`).all();
      const { results: posts } = await db.prepare(`SELECT p.id, p.thread_id, p.author, substr(p.author_hash, 1, 10) AS uid, p.body, p.quote_id,
          p.created_at, p.edited_at, p.thanks
        FROM bretler_posts p JOIN bretler_threads t ON t.id = p.thread_id
        WHERE p.deleted = 0 AND t.deleted = 0 ORDER BY p.id LIMIT 50000`).all();
      const tm = await tagsFor(db, threads.map((t) => t.id));
      for (const t of threads) t.tags = tm.get(t.id) || [];
      const forums = FORUMS.map(({ id, name, icon, desc }) => ({ id, name, icon, desc }));
      const site = (await loadTexts(db)).site_name;
      const content = JSON.stringify({ site, forums, threads, posts });
      const hash = (await sha(content)).slice(0, 16);
      // hash ראשון בקובץ - סקריפט העדכון שבדיסק משווה אותו כדי לדעת אם היו שינויים
      const body = `{"hash":"${hash}","synced_at":${now()},` + content.slice(1);
      if (u.searchParams.get('fmt') === 'js') {
        return new Response('window.BRETLER_DATA=' + body + ';\n', {
          headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    return json({ ok: false, error: 'bad_op' }, 400);
  } catch (e) {
    return json({ ok: false, error: 'server', detail: String(e && e.message || e) }, 500);
  }
}

// ---------- POST ----------
export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const pu = new URL(request.url);
  if (pu.searchParams.get('op') === 'upload') {
    try { await ensure(db); return await upload(db, request, pu); }
    catch (e) { return json({ ok: false, error: 'server', detail: String(e && e.message || e) }, 500); }
  }
  let d;
  try { d = await request.json(); } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  try {
    await ensure(db);
    const FORUMS = await loadForums(db);
    const FORUM_IDS = new Set(FORUMS.map((f) => f.id));
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const ipHash = (await sha('bretler:' + ip)).slice(0, 24);
    const isAdmin = d.admin_key ? await checkCode(db, 'admin', String(d.admin_key), ipHash, env) : false;
    const isAgent = d.agent_key ? await checkCode(db, 'agent', String(d.agent_key), ipHash, env) : false;
    if ((d.admin_key && !isAdmin) || (d.agent_key && !isAgent)) {
      if (d.op === 'admin_check' || String(d.op || '').startsWith('agent_') || d.op === 'admin_change_code')
        return json({ ok: false, error: (await tooManyFails(db, ipHash)) ? 'locked_out' : 'unauthorized' }, 401);
    }

    const user = await sessionUser(db, request);
    if (!user && !isAdmin && !OPEN_OPS.has(d.op)) return json({ ok: false, error: 'login_required' }, 401);
    // כתיבה בפורום - רק משתמש מחובר (גם למנהל)
    if (!user && ['new_thread', 'reply', 'thanks'].includes(d.op)) return json({ ok: false, error: 'login_required' }, 401);

    async function rateLimited() {
      if (isAdmin) return false;
      const r = await db.prepare('SELECT COUNT(*) n FROM bretler_posts WHERE ip_hash = ? AND created_at > ?')
        .bind(ipHash, now() - WRITE_WINDOW).first();
      return (r?.n || 0) >= WRITE_MAX;
    }
    // הכותב = המשתמש המחובר (השם מרשימת המורשים)
    function validAuthor() {
      return { author: user.name, key: 'user:' + user.email };
    }

    switch (d.op) {
      case 'admin_check':
        return json({ ok: isAdmin });

      // ── כניסה ──
      case 'login_request': {
        const email = normEmail(d.email);
        if (!isEmail(email)) return json({ ok: false, error: 'bad_email' }, 400);
        const t = now();
        const byIp = await db.prepare('SELECT COUNT(*) n FROM bretler_login_codes WHERE ip_hash = ? AND created_at > ?').bind(ipHash, t - 3600).first();
        if ((byIp?.n || 0) >= CODE_PER_IP) return json({ ok: false, error: 'rate' }, 429);
        const u = await db.prepare('SELECT email, name FROM bretler_users WHERE email = ? AND active = 1').bind(email).first();
        // כתובת לא מורשית: אותה תשובה כמו מורשית (לא מגלים מי ברשימה), אבל נספרת במגבלת ה-IP
        if (!u) {
          await db.prepare('INSERT INTO bretler_login_codes (email, code_hash, ip_hash, created_at, expires_at, used) VALUES (?, ?, ?, ?, ?, 1)').bind(email, '-', ipHash, t, t).run();
          return json({ ok: true });
        }
        const byEmail = await db.prepare("SELECT COUNT(*) n FROM bretler_login_codes WHERE email = ? AND code_hash <> '-' AND created_at > ?").bind(email, t - 900).first();
        if ((byEmail?.n || 0) >= CODE_PER_EMAIL) return json({ ok: false, error: 'rate' }, 429);
        const arr = new Uint32Array(1); crypto.getRandomValues(arr);
        const code = String(arr[0] % 1000000).padStart(6, '0');
        await db.prepare('UPDATE bretler_login_codes SET used = 1 WHERE email = ? AND used = 0').bind(email).run();
        await db.prepare('INSERT INTO bretler_login_codes (email, code_hash, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
          .bind(email, await sha('code:' + email + ':' + code), ipHash, t, t + CODE_MINUTES * 60).run();
        let sent = null;
        try { sent = await sendViaScript(env, [{ to: email, ...loginMail(u.name, code, (await loadTexts(db)).site_name) }]); } catch (e) { console.log('bretler login mail: ' + (e && e.message)); }
        if (!sent) return json({ ok: false, error: 'mail_failed' }, 502);
        await db.prepare('DELETE FROM bretler_login_codes WHERE created_at < ?').bind(t - 86400).run();
        return json({ ok: true });
      }
      case 'login_verify': {
        const email = normEmail(d.email);
        const code = String(d.code || '').replace(/\D/g, '');
        const t = now();
        const row = await db.prepare(`SELECT rowid, code_hash, tries FROM bretler_login_codes
          WHERE email = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1`).bind(email, t).first();
        if (!row) return json({ ok: false, error: 'code_expired' }, 400);
        if (row.tries >= CODE_TRIES) return json({ ok: false, error: 'code_tries' }, 400);
        if ((await sha('code:' + email + ':' + code)) !== row.code_hash) {
          await db.prepare('UPDATE bretler_login_codes SET tries = tries + 1 WHERE rowid = ?').bind(row.rowid).run();
          return json({ ok: false, error: 'code_wrong' }, 400);
        }
        const u = await db.prepare('SELECT email, name FROM bretler_users WHERE email = ? AND active = 1').bind(email).first();
        if (!u) return json({ ok: false, error: 'code_expired' }, 400);
        await db.prepare('UPDATE bretler_login_codes SET used = 1 WHERE rowid = ?').bind(row.rowid).run();
        const token = rndToken();
        await db.prepare('INSERT INTO bretler_sessions (token_hash, email, created_at, expires_at, last_seen, ua) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(await sha('session:' + token), email, t, t + SESSION_DAYS * 86400, t, clip(request.headers.get('User-Agent'), 200)).run();
        await db.prepare('UPDATE bretler_users SET last_login = ? WHERE email = ?').bind(t, email).run();
        await db.prepare('DELETE FROM bretler_sessions WHERE expires_at < ?').bind(t).run();
        return json({ ok: true, token, user: { email: u.email, name: u.name } });
      }
      case 'export_key': {          // מפתח קריאה אישי (קבוע) לסקריפט העדכון שבדיסק און קי; reset:true = מפתח חדש (הקודם מפסיק לעבוד)
        if (!user) return json({ ok: false, error: 'login_required' }, 401);
        const cur = await db.prepare('SELECT export_key FROM bretler_users WHERE email = ?').bind(user.email).first();
        if (cur?.export_key && !d.reset) return json({ ok: true, key: cur.export_key });
        const k = rndToken(24);
        await db.prepare('UPDATE bretler_users SET export_key = ? WHERE email = ?').bind(k, user.email).run();
        return json({ ok: true, key: k });
      }
      case 'me':
        return json({ ok: true, user: user ? { email: user.email, name: user.name } : null });
      case 'logout':
        if (user) await db.prepare('DELETE FROM bretler_sessions WHERE token_hash = ?').bind(user.token_hash).run();
        return json({ ok: true });

      // ── ניהול משתמשים מורשים ──
      case 'users_list': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const { results } = await db.prepare(`SELECT u.email, u.name, u.active, u.created_at, u.last_login,
          (SELECT COUNT(*) FROM bretler_sessions s WHERE s.email = u.email AND s.expires_at > ?) AS sessions
          FROM bretler_users u ORDER BY u.created_at, u.email`).bind(now()).all();
        return json({ ok: true, users: results });
      }
      case 'user_save': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const email = normEmail(d.email);
        const name = clip(d.name, LIMITS.author).replace(/\s+/g, ' ');
        if (!isEmail(email)) return json({ ok: false, error: 'bad_email' }, 400);
        if (name.length < 2) return json({ ok: false, error: 'author_short' }, 400);
        const active = d.active === false || d.active === 0 ? 0 : 1;
        await db.prepare(`INSERT INTO bretler_users (email, name, active, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(email) DO UPDATE SET name = excluded.name, active = excluded.active`).bind(email, name, active, now()).run();
        if (!active) await db.prepare('DELETE FROM bretler_sessions WHERE email = ?').bind(email).run();
        return json({ ok: true });
      }
      case 'user_delete': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const email = normEmail(d.email);
        await db.prepare('DELETE FROM bretler_sessions WHERE email = ?').bind(email).run();
        await db.prepare('DELETE FROM bretler_users WHERE email = ?').bind(email).run();
        return json({ ok: true });
      }

      case 'import_url': {
        // ייבוא חד-פעמי של פורומים, דיונים, הודעות ונושאים מייצוא JSON של פורום אחר (op=export)
        if (!isAdmin) return json({ ok: false, error: 'forbidden' }, 403);
        const done = await db.prepare("SELECT value FROM bretler_config WHERE key = 'imported'").first();
        if (done && !d.force) return json({ ok: false, error: 'already_imported', at: +done.value }, 409);
        let src;
        try { src = new URL(String(d.url || '')); } catch { return json({ ok: false, error: 'bad_url' }, 400); }
        if (src.protocol !== 'https:') return json({ ok: false, error: 'bad_url' }, 400);
        let ex;
        try { const r = await fetch(src.toString(), { headers: { Accept: 'application/json' } }); ex = await r.json(); } catch { return json({ ok: false, error: 'import_fetch' }, 502); }
        if (!ex || !Array.isArray(ex.forums) || !Array.isArray(ex.threads) || !Array.isArray(ex.posts)) return json({ ok: false, error: 'import_format' }, 400);
        // פורומים: עדכון לפי מזהה, באותו סדר; פורומי ברירת מחדל ריקים שלא קיימים במקור - נמחקים
        const srcIds = new Set();
        let sort = 0;
        for (const f of ex.forums) {
          const id = String(f.id || '').slice(0, 40); if (!id) continue; srcIds.add(id);
          await db.prepare(`INSERT INTO bretler_forums (id, name, icon, description, sort) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, description = excluded.description, sort = excluded.sort`)
            .bind(id, clip(f.name, 60) || id, clip(f.icon, 8), clip(f.desc, 200), sort++).run();
        }
        for (const f of FORUMS) {
          if (srcIds.has(f.id)) continue;
          const n = await db.prepare('SELECT COUNT(*) n FROM bretler_threads WHERE forum = ?').bind(f.id).first();
          if (!n?.n) await db.prepare('DELETE FROM bretler_forums WHERE id = ?').bind(f.id).run();
          else await db.prepare('UPDATE bretler_forums SET sort = ? WHERE id = ?').bind(sort++, f.id).run();
        }
        // דיונים והודעות (מזהים חדשים; ציטוטים ממופים למזהים החדשים)
        const tmap = new Map(), pmap = new Map();
        const posts = [...ex.posts].sort((a, b) => a.id - b.id);
        let nt = 0, np = 0;
        for (const t of [...ex.threads].sort((a, b) => a.id - b.id)) {
          if (!srcIds.has(String(t.forum))) continue;
          const r = await db.prepare(`INSERT INTO bretler_threads (forum, title, author, created_at, last_at, replies, pinned, locked)
            VALUES (?, ?, ?, ?, ?, 0, ?, ?) RETURNING id`).bind(String(t.forum), clip(t.title, LIMITS.title), clip(t.author, LIMITS.author),
            +t.created_at || now(), +t.last_at || +t.created_at || now(), t.pinned ? 1 : 0, t.locked ? 1 : 0).first();
          tmap.set(t.id, r.id); nt++;
          for (const tag of (Array.isArray(t.tags) ? t.tags : []).slice(0, 8))
            await db.prepare('INSERT OR IGNORE INTO bretler_tags (thread_id, tag) VALUES (?, ?)').bind(r.id, clip(tag, 30)).run();
        }
        for (const p of posts) {
          const tid = tmap.get(p.thread_id); if (!tid) continue;
          const r = await db.prepare(`INSERT INTO bretler_posts (thread_id, author, author_hash, body, quote_id, created_at, edited_at, thanks)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(tid, clip(p.author, LIMITS.author), 'import:' + String(p.uid || '').slice(0, 10),
            String(p.body || '').slice(0, LIMITS.body), p.quote_id ? (pmap.get(p.quote_id) ?? null) : null,
            +p.created_at || now(), p.edited_at ? +p.edited_at : null, Math.max(0, +p.thanks || 0)).first();
          pmap.set(p.id, r.id); np++;
        }
        // מונים ופרטי ההודעה האחרונה בכל דיון
        for (const tid of tmap.values()) {
          const last = await db.prepare('SELECT id, author, created_at FROM bretler_posts WHERE thread_id = ? AND deleted = 0 ORDER BY id DESC LIMIT 1').bind(tid).first();
          const cnt = await db.prepare('SELECT COUNT(*) n FROM bretler_posts WHERE thread_id = ? AND deleted = 0').bind(tid).first();
          if (last) await db.prepare('UPDATE bretler_threads SET replies = ?, last_at = ?, last_author = ?, last_post_id = ? WHERE id = ?')
            .bind(Math.max(0, (cnt?.n || 1) - 1), last.created_at, last.author, last.id, tid).run();
        }
        await db.prepare("INSERT INTO bretler_config (key, value) VALUES ('imported', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(now())).run();
        return json({ ok: true, forums: srcIds.size, threads: nt, posts: np });
      }
      case 'texts_save': {
        if (!isAdmin) return json({ ok: false, error: 'forbidden' }, 403);
        const inp = d.texts && typeof d.texts === 'object' ? d.texts : {};
        const out = {};
        for (const k of Object.keys(TEXT_DEFAULTS)) {
          const v = String(inp[k] ?? '').replace(/\r\n?/g, '\n').trim().slice(0, TEXT_MAX[k] || 200);
          if (v && v !== TEXT_DEFAULTS[k]) out[k] = v;
        }
        await db.prepare("INSERT INTO bretler_config (key, value) VALUES ('texts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(out)).run();
        return json({ ok: true, texts: await loadTexts(db) });
      }
      case 'admin_change_code': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const nc = String(d.new_code || '');
        if (nc.length < 4) return json({ ok: false, error: 'code_short' }, 400);
        await db.prepare("INSERT INTO bretler_config (key, value) VALUES ('admin_hash', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .bind(await sha('bretler-admin:' + nc)).run();
        return json({ ok: true });
      }

      // ── הוראות לסוכן הפיתוח ──
      case 'agent_list': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const { results } = await db.prepare('SELECT * FROM bretler_agent_tasks ORDER BY id DESC LIMIT 200').all();
        const last = await db.prepare("SELECT value FROM bretler_config WHERE key = 'agent_seen'").first();
        return json({ ok: true, tasks: results.map(taskOut), agent_seen: last ? +last.value : null });
      }
      case 'agent_add': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const title = clip(d.title, 140).replace(/\s+/g, ' ');
        const body = clip(d.body, LIMITS.body);
        if (title.length < 3) return json({ ok: false, error: 'title_short' }, 400);
        const mode = d.mode === 'publish' ? 'publish' : 'review';
        const t = now();
        const r = await db.prepare(`INSERT INTO bretler_agent_tasks (title, mode, status, messages, created_at, updated_at)
          VALUES (?, ?, 'pending', ?, ?, ?) RETURNING id`).bind(title, mode, JSON.stringify(body ? [{ from: 'admin', text: body, at: t, kind: 'instruction' }] : []), t, t).first();
        return json({ ok: true, id: r.id });
      }
      case 'agent_action': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const id = parseInt(d.id, 10);
        const t = await db.prepare('SELECT * FROM bretler_agent_tasks WHERE id = ?').bind(id).first();
        if (!t) return json({ ok: false, error: 'not_found' }, 404);
        const a = d.action;
        if (a === 'delete') { await db.prepare('DELETE FROM bretler_agent_tasks WHERE id = ?').bind(id).run(); return json({ ok: true }); }
        if (a === 'approve') {
          if (t.status !== 'review') return json({ ok: false, error: 'bad_state' }, 400);
          await addMsg(db, id, 'admin', clip(d.text, LIMITS.body) || 'מאושר - למזג לאתר', { status: 'approved' }); return json({ ok: true });
        }
        if (a === 'cancel') { await addMsg(db, id, 'admin', clip(d.text, LIMITS.body) || 'בוטל', { status: 'cancelled' }); return json({ ok: true }); }
        if (a === 'retry' || a === 'reply') {
          const text = clip(d.text, LIMITS.body);
          if (a === 'reply' && text.length < 2) return json({ ok: false, error: 'body_short' }, 400);
          // תגובה / בקשת תיקון מחזירה את ההוראה לתור הסוכן
          await addMsg(db, id, 'admin', text || 'לנסות שוב', { status: 'pending' }, t.status === 'needs_info' ? 'answer' : 'reply'); return json({ ok: true });
        }
        return json({ ok: false, error: 'bad_action' }, 400);
      }
      case 'agent_next': {
        if (!isAgent) return json({ ok: false, error: 'unauthorized' }, 401);
        await db.prepare("INSERT INTO bretler_config (key, value) VALUES ('agent_seen', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(now())).run();
        const { results } = await db.prepare("SELECT * FROM bretler_agent_tasks WHERE status IN ('pending', 'approved', 'working') ORDER BY id").all();
        return json({ ok: true, tasks: results.map(taskOut) });
      }
      case 'agent_update': {
        if (!isAgent) return json({ ok: false, error: 'unauthorized' }, 401);
        const id = parseInt(d.id, 10);
        if (!AGENT_STATUS.includes(d.status)) return json({ ok: false, error: 'bad_status' }, 400);
        const f = { status: d.status };
        if (d.branch) f.branch = clip(d.branch, 200);
        if (d.commit) f.commit_sha = clip(d.commit, 80);
        // מצב עבודה: שלב נוכחי (progress) ואחוז התקדמות (percent)
        if (d.progress !== undefined) f.progress = clip(d.progress, 300);
        if (d.percent !== undefined) f.percent = Math.max(0, Math.min(100, parseInt(d.percent, 10) || 0));
        if (d.status === 'done') f.percent = 100;
        const kind = ['note', 'question', 'report'].includes(d.kind) ? d.kind : (d.status === 'needs_info' ? 'question' : 'report');
        if (!(await addMsg(db, id, 'agent', clip(d.text, LIMITS.body), f, kind))) return json({ ok: false, error: 'not_found' }, 404);
        return json({ ok: true });
      }

      case 'new_thread': {
        const a = validAuthor(); if (a.err) return json({ ok: false, error: a.err }, 400);
        const forum = String(d.forum || '');
        if (!FORUM_IDS.has(forum)) return json({ ok: false, error: 'no_forum' }, 400);
        const title = clip(d.title, LIMITS.title).replace(/\s+/g, ' ');
        const body = clip(d.body, LIMITS.body);
        if (title.length < 3) return json({ ok: false, error: 'title_short' }, 400);
        if (body.length < 2) return json({ ok: false, error: 'body_short' }, 400);
        if (await rateLimited()) return json({ ok: false, error: 'rate' }, 429);
        const t = now();
        const th = await db.prepare(`INSERT INTO bretler_threads (forum, title, author, created_at, last_at, last_author)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING id`).bind(forum, title, a.author, t, t, a.author).first();
        const ah = await sha('author:' + a.key);
        const p = await db.prepare(`INSERT INTO bretler_posts (thread_id, author, author_hash, body, created_at, ip_hash)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING id`).bind(th.id, a.author, ah, body, t, ipHash).first();
        await db.prepare('UPDATE bretler_threads SET last_post_id = ? WHERE id = ?').bind(p.id, th.id).run();
        await setTags(db, th.id, cleanTags(d.tags));
        return json({ ok: true, thread_id: th.id, post_id: p.id });
      }

      case 'reply': {
        const a = validAuthor(); if (a.err) return json({ ok: false, error: a.err }, 400);
        const tid = parseInt(d.thread_id, 10);
        const th = await db.prepare('SELECT id, locked FROM bretler_threads WHERE id = ? AND deleted = 0').bind(tid).first();
        if (!th) return json({ ok: false, error: 'not_found' }, 404);
        if (th.locked && !isAdmin) return json({ ok: false, error: 'locked' }, 403);
        const body = clip(d.body, LIMITS.body);
        if (body.length < 2) return json({ ok: false, error: 'body_short' }, 400);
        if (await rateLimited()) return json({ ok: false, error: 'rate' }, 429);
        let quote = parseInt(d.quote_id, 10) || null;
        if (quote) {
          const q = await db.prepare('SELECT id FROM bretler_posts WHERE id = ? AND thread_id = ?').bind(quote, tid).first();
          if (!q) quote = null;
        }
        const t = now();
        const ah = await sha('author:' + a.key);
        const p = await db.prepare(`INSERT INTO bretler_posts (thread_id, author, author_hash, body, quote_id, created_at, ip_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(tid, a.author, ah, body, quote, t, ipHash).first();
        await db.prepare(`UPDATE bretler_threads SET replies = replies + 1, last_at = ?, last_author = ?, last_post_id = ? WHERE id = ?`)
          .bind(t, a.author, p.id, tid).run();
        return json({ ok: true, post_id: p.id });
      }

      case 'edit':
      case 'delete': {
        const pid = parseInt(d.post_id, 10);
        const p = await db.prepare('SELECT * FROM bretler_posts WHERE id = ? AND deleted = 0').bind(pid).first();
        if (!p) return json({ ok: false, error: 'not_found' }, 404);
        if (!isAdmin) {
          if (!user || (await sha('author:user:' + user.email)) !== p.author_hash) return json({ ok: false, error: 'forbidden' }, 403);
          if (now() - p.created_at > EDIT_MINUTES * 60) return json({ ok: false, error: 'too_late' }, 403);
        }
        const first = await db.prepare('SELECT MIN(id) m FROM bretler_posts WHERE thread_id = ?').bind(p.thread_id).first();
        const isFirst = first?.m === p.id;
        if (d.op === 'edit') {
          const body = clip(d.body, LIMITS.body);
          if (body.length < 2) return json({ ok: false, error: 'body_short' }, 400);
          await db.prepare('UPDATE bretler_posts SET body = ?, edited_at = ? WHERE id = ?').bind(body, now(), pid).run();
          if (isFirst && d.title) {
            const title = clip(d.title, LIMITS.title).replace(/\s+/g, ' ');
            if (title.length >= 3) await db.prepare('UPDATE bretler_threads SET title = ? WHERE id = ?').bind(title, p.thread_id).run();
          }
          if (isFirst && d.tags !== undefined) await setTags(db, p.thread_id, cleanTags(d.tags));
          return json({ ok: true });
        }
        // מחיקה: הודעה ראשונה = כל הדיון
        if (isFirst) {
          await db.prepare('UPDATE bretler_threads SET deleted = 1 WHERE id = ?').bind(p.thread_id).run();
          return json({ ok: true, thread_deleted: true });
        }
        await db.prepare('UPDATE bretler_posts SET deleted = 1 WHERE id = ?').bind(pid).run();
        await db.prepare('UPDATE bretler_threads SET replies = MAX(0, replies - 1) WHERE id = ?').bind(p.thread_id).run();
        return json({ ok: true });
      }

      case 'thanks': {
        const pid = parseInt(d.post_id, 10);
        const voter = (await sha('voter:user:' + user.email)).slice(0, 32);
        const p = await db.prepare('SELECT id FROM bretler_posts WHERE id = ? AND deleted = 0').bind(pid).first();
        if (!p) return json({ ok: false, error: 'not_found' }, 404);
        const ins = await db.prepare('INSERT OR IGNORE INTO bretler_thanks (post_id, voter) VALUES (?, ?)').bind(pid, voter).run();
        if (ins.meta && ins.meta.changes) await db.prepare('UPDATE bretler_posts SET thanks = thanks + 1 WHERE id = ?').bind(pid).run();
        const r = await db.prepare('SELECT thanks FROM bretler_posts WHERE id = ?').bind(pid).first();
        return json({ ok: true, thanks: r.thanks, already: !(ins.meta && ins.meta.changes) });
      }

      // ── ניהול פורומים ──
      case 'forum_save': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const name = clip(d.name, 60).replace(/\s+/g, ' ');
        const desc = clip(d.desc, 200).replace(/\s+/g, ' ');
        const icon = clip(d.icon, 8) || '💬';
        if (name.length < 2) return json({ ok: false, error: 'name_short' }, 400);
        if (d.id && FORUM_IDS.has(d.id)) {
          await db.prepare('UPDATE bretler_forums SET name = ?, description = ?, icon = ? WHERE id = ?').bind(name, desc, icon, d.id).run();
          return json({ ok: true, id: d.id });
        }
        const id = 'f' + Date.now().toString(36);
        const mx = await db.prepare('SELECT COALESCE(MAX(sort), 0) m FROM bretler_forums').first();
        await db.prepare('INSERT INTO bretler_forums (id, name, icon, description, sort) VALUES (?, ?, ?, ?, ?)').bind(id, name, icon, desc, (mx?.m || 0) + 10).run();
        return json({ ok: true, id });
      }
      case 'forum_order': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const ids = (Array.isArray(d.ids) ? d.ids : []).filter((x) => FORUM_IDS.has(x));
        if (ids.length) await db.batch(ids.map((x, i) => db.prepare('UPDATE bretler_forums SET sort = ? WHERE id = ?').bind((i + 1) * 10, x)));
        return json({ ok: true });
      }
      case 'forum_delete': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        if (!FORUM_IDS.has(d.id)) return json({ ok: false, error: 'no_forum' }, 404);
        if (FORUMS.length <= 1) return json({ ok: false, error: 'last_forum' }, 400);
        // move_to = פורום שאליו יועברו הדיונים; בלי move_to - הדיונים נמחקים
        if (d.move_to) {
          if (!FORUM_IDS.has(d.move_to) || d.move_to === d.id) return json({ ok: false, error: 'no_forum' }, 400);
          await db.prepare('UPDATE bretler_threads SET forum = ? WHERE forum = ?').bind(d.move_to, d.id).run();
        } else {
          await db.prepare('UPDATE bretler_threads SET deleted = 1 WHERE forum = ?').bind(d.id).run();
        }
        await db.prepare('DELETE FROM bretler_forums WHERE id = ?').bind(d.id).run();
        return json({ ok: true });
      }

      case 'mod': {
        if (!isAdmin) return json({ ok: false, error: 'unauthorized' }, 401);
        const tid = parseInt(d.thread_id, 10);
        const sql = {
          pin: 'UPDATE bretler_threads SET pinned = 1 WHERE id = ?',
          unpin: 'UPDATE bretler_threads SET pinned = 0 WHERE id = ?',
          lock: 'UPDATE bretler_threads SET locked = 1 WHERE id = ?',
          unlock: 'UPDATE bretler_threads SET locked = 0 WHERE id = ?',
          delete: 'UPDATE bretler_threads SET deleted = 1 WHERE id = ?',
        }[d.action];
        if (d.action === 'tags') { await setTags(db, tid, cleanTags(d.tags)); return json({ ok: true }); }
        if (d.action === 'rename') {
          const title = clip(d.title, LIMITS.title).replace(/\s+/g, ' ');
          if (title.length < 3) return json({ ok: false, error: 'title_short' }, 400);
          await db.prepare('UPDATE bretler_threads SET title = ? WHERE id = ?').bind(title, tid).run();
          return json({ ok: true });
        }
        if (d.action === 'move') {
          if (!FORUM_IDS.has(d.forum)) return json({ ok: false, error: 'no_forum' }, 400);
          await db.prepare('UPDATE bretler_threads SET forum = ? WHERE id = ?').bind(d.forum, tid).run();
          return json({ ok: true });
        }
        if (!sql) return json({ ok: false, error: 'bad_action' }, 400);
        await db.prepare(sql).bind(tid).run();
        return json({ ok: true });
      }
    }
    return json({ ok: false, error: 'bad_op' }, 400);
  } catch (e) {
    return json({ ok: false, error: 'server', detail: String(e && e.message || e) }, 500);
  }
}

// העלאת קובץ מצורף: גוף הבקשה הוא תוכן הקובץ, השם בפרמטר name
async function upload(db, request, u) {
  const name = clip(u.searchParams.get('name'), 120).replace(/[\\/:*?"<>|{}\x00-\x1f]+/g, '_').replace(/\s+/g, ' ') || 'file';
  const ext = extOf(name);
  if (!FILE_TYPES[ext]) return json({ ok: false, error: 'file_type' }, 400);
  const len = +(request.headers.get('Content-Length') || 0);
  if (len > FILE_MAX) return json({ ok: false, error: 'file_big' }, 413);
  const ipHash = (await sha('bretler:' + (request.headers.get('CF-Connecting-IP') || ''))).slice(0, 24);
  const r = await db.prepare('SELECT COUNT(*) n FROM bretler_files WHERE ip_hash = ? AND created_at > ?').bind(ipHash, now() - FILE_WINDOW).first();
  if ((r?.n || 0) >= FILE_RATE) return json({ ok: false, error: 'rate' }, 429);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) return json({ ok: false, error: 'file_empty' }, 400);
  if (buf.length > FILE_MAX) return json({ ok: false, error: 'file_big' }, 413);
  const tot = await db.prepare('SELECT COALESCE(SUM(size), 0) s FROM bretler_files').first();
  if ((tot?.s || 0) + buf.length > FILE_TOTAL_MAX) return json({ ok: false, error: 'storage_full' }, 507);
  const tb = new Uint8Array(12); crypto.getRandomValues(tb);
  const token = btoa(String.fromCharCode(...tb)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const chunks = Math.ceil(buf.length / FILE_CHUNK);
  const f = await db.prepare(`INSERT INTO bretler_files (token, name, ext, size, chunks, created_at, ip_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(token, name, ext, buf.length, chunks, now(), ipHash).first();
  for (let i = 0; i < chunks; i++) {
    await db.prepare('INSERT INTO bretler_file_chunks (file_id, n, data) VALUES (?, ?, ?)')
      .bind(f.id, i, buf.slice(i * FILE_CHUNK, (i + 1) * FILE_CHUNK).buffer).run();
  }
  return json({ ok: true, file: { token, name, size: buf.length, ext } });
}
