import { createHash, randomInt, randomUUID } from 'node:crypto';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const reference = () => 'ILP-' + Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
const DUPLICATE_WINDOW = 15 * 60_000;

// Uses the assistant's database, so one backup file holds every customer record.
export class FormsStore {
  constructor(db, { now = Date.now } = {}) {
    this.db = db; this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS partner_applications(id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, digest TEXT NOT NULL, language TEXT NOT NULL, fields TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS partner_files(id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES partner_applications(id), name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, content BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS interests(id TEXT PRIMARY KEY, email TEXT NOT NULL, choice TEXT NOT NULL, language TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, UNIQUE(email,choice));
      CREATE TABLE IF NOT EXISTS app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    db.prepare("INSERT OR IGNORE INTO app_meta VALUES('created',?)").run(String(this.now()));
  }
  createdAt() { return Number(this.db.prepare("SELECT value FROM app_meta WHERE key='created'").get().value); }
  storedBytes() { return this.db.prepare('SELECT coalesce(sum(size),0) AS total FROM partner_files').get().total; }
  addApplication(fields, files, language) {
    const digest = createHash('sha256').update(JSON.stringify([fields, files.map(file => [file.name, createHash('sha256').update(file.content).digest('hex')])])).digest('hex');
    // A retry after a lost response receives the original reference instead of a second record.
    const existing = this.db.prepare('SELECT reference FROM partner_applications WHERE digest=? AND created>?').get(digest, this.now() - DUPLICATE_WINDOW);
    if (existing) return existing.reference;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const id = randomUUID(); let code;
      do code = reference(); while (this.db.prepare('SELECT 1 FROM partner_applications WHERE reference=?').get(code));
      this.db.prepare('INSERT INTO partner_applications(id,reference,digest,language,fields,created) VALUES(?,?,?,?,?,?)').run(id, code, digest, language, JSON.stringify(fields), this.now());
      const insert = this.db.prepare('INSERT INTO partner_files VALUES(?,?,?,?,?,?)');
      for (const file of files) insert.run(randomUUID(), id, file.name, file.mime, file.content.length, file.content);
      this.db.exec('COMMIT');
      return code;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  addInterest(email, choice, language) {
    this.db.prepare('INSERT INTO interests(id,email,choice,language,created) VALUES(?,?,?,?,?) ON CONFLICT(email,choice) DO NOTHING').run(randomUUID(), email, choice, language, this.now());
  }
  applications(limit = 200) { return this.db.prepare('SELECT * FROM partner_applications ORDER BY done, created DESC LIMIT ?').all(limit).map(row => ({ ...row, fields: JSON.parse(row.fields) })); }
  application(id) {
    const row = this.db.prepare('SELECT * FROM partner_applications WHERE id=?').get(id);
    return row && { ...row, fields: JSON.parse(row.fields), files: this.db.prepare('SELECT id,name,mime,size FROM partner_files WHERE application_id=?').all(id) };
  }
  file(id) { return this.db.prepare('SELECT * FROM partner_files WHERE id=?').get(id); }
  interests(limit = 500) { return this.db.prepare('SELECT * FROM interests ORDER BY done, created DESC LIMIT ?').all(limit); }
  setDone(kind, id, done) {
    const table = { partner: 'partner_applications', interest: 'interests' }[kind];
    return !!table && this.db.prepare(`UPDATE ${table} SET done=? WHERE id=?`).run(done ? 1 : 0, id).changes > 0;
  }
}
