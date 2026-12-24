// Reads the visits and their lengths from the "History" file of a Chromium browser (Chrome, Edge, Brave), which the user
// chooses in the history report. The history API of extensions gives no lengths; the file has them (visits.visit_duration).
//
// The file is an SQLite database. This is a small read-only reader for ordinary tables: b-tree pages, records and
// overflow pages (https://www.sqlite.org/fileformat2.html). It knows no SQL, indexes or write-ahead log.

const HEADER = 'SQLite format 3\0';
const EPOCH_1601_MS = 11644473600000;       // Chromium counts microseconds since 1601
const CHAIN_END = 0x20000000;               // page transition flag: the last page of a chain of redirects
const SUBFRAME = 3; const RELOAD = 8;       // page transition types that nobody chose to visit
const utf8 = new TextDecoder();

class Database {
  constructor(buffer) {
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
    if (this.bytes.length < 512 || utf8.decode(this.bytes.subarray(0, 16)) !== HEADER || this.view.getUint32(56) > 1) throw new Error('not an SQLite file in UTF-8');
    const size = this.view.getUint16(16);
    this.pageSize = size === 1 ? 65536 : size;
    if (this.pageSize < 512) throw new Error('bad page size');
    this.usable = this.pageSize - this.bytes[20];
  }

  varint(at) {
    let v = 0;
    for (let i = 0; i < 8; i++) { const b = this.bytes[at + i]; v = v * 128 + (b & 127); if (b < 128) return [v, at + i + 1]; }
    return [v * 256 + this.bytes[at + 8], at + 9];
  }

  /** The bytes of a cell's record, put together when it continues on overflow pages. */
  payload(at, size) {
    const max = this.usable - 35;
    if (size <= max) return this.bytes.subarray(at, at + size);
    if (size > this.bytes.length) throw new Error('damaged record');
    const min = Math.floor(((this.usable - 12) * 32) / 255) - 23;
    const k = min + ((size - min) % (this.usable - 4));
    let have = k <= max ? k : min;
    const out = new Uint8Array(size);
    out.set(this.bytes.subarray(at, at + have));
    let page = this.view.getUint32(at + have);
    while (have < size && page) {
      const p = (page - 1) * this.pageSize;
      const n = Math.min(this.usable - 4, size - have);
      out.set(this.bytes.subarray(p + 4, p + 4 + n), have);
      have += n;
      page = this.view.getUint32(p);
    }
    return out;
  }

  /** Decodes the first `count` columns of a record. */
  static record(data, count) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const varint = (at) => { let v = 0; for (let i = 0; i < 9; i++) { const b = data[at + i]; v = v * 128 + (b & 127); if (b < 128) return [v, at + i + 1]; } return [v, at + 9]; };
    let [end, at] = varint(0);
    let body = end;
    const row = [];
    while (at < end && row.length < count) {
      let type; [type, at] = varint(at);
      if (type === 0 || type > 11) {
        const n = type > 11 ? Math.floor((type - 12) / 2) : 0;
        row.push(type === 0 ? null : type % 2 ? utf8.decode(data.subarray(body, body + n)) : data.subarray(body, body + n));
        body += n;
      } else if (type >= 8) row.push(type - 8);                 // the constants 0 and 1
      else if (type === 7) { row.push(view.getFloat64(body)); body += 8; } else {
        const n = [0, 1, 2, 3, 4, 6, 8][type];
        let v = view.getInt8(body);
        for (let i = 1; i < n; i++) v = v * 256 + data[body + i];
        row.push(v);
        body += n;
      }
    }
    return row;
  }

  /** Calls `each(rowid, row)` for the rows of the table whose b-tree starts at page `root`. */
  walk(root, count, each) {
    const todo = [root];
    const seen = new Set();
    while (todo.length) {
      const page = todo.pop();
      const p = (page - 1) * this.pageSize;
      if (page < 1 || p + this.pageSize > this.bytes.length || seen.has(page)) throw new Error('damaged file');
      seen.add(page);
      const h = page === 1 ? p + 100 : p;
      const kind = this.bytes[h];
      if (kind !== 13 && kind !== 5) throw new Error('not a table');
      const cells = this.view.getUint16(h + 3);
      const list = h + (kind === 5 ? 12 : 8);
      for (let i = 0; i < cells; i++) {
        const at = p + this.view.getUint16(list + 2 * i);
        if (kind === 5) { todo.push(this.view.getUint32(at)); continue; }
        const [size, a] = this.varint(at);
        const [rowid, b] = this.varint(a);
        each(rowid, Database.record(this.payload(b, size), count));
      }
      if (kind === 5) todo.push(this.view.getUint32(h + 8));
    }
  }

  /** Root page and column names of a table. */
  table(name) {
    let found = null;
    this.walk(1, 5, (id, [type, n, , root, sql]) => { if (type === 'table' && n === name) found = { root, sql }; });
    if (!found) throw new Error(`no table ${name}`);
    const body = found.sql.slice(found.sql.indexOf('(') + 1, found.sql.lastIndexOf(')')).replace(/\([^)]*\)/g, '');
    return { root: found.root, columns: body.split(',').map((c) => c.trim().split(/\s+/)[0].replace(/["'`[\]]/g, '')) };
  }

  /** Calls `each(rowid, values)` with the named columns, in the order given. */
  read(name, wanted, each) {
    const { root, columns } = this.table(name);
    const at = wanted.map((w) => { const i = columns.indexOf(w); if (i < 0) throw new Error(`no column ${name}.${w}`); return i; });
    this.walk(root, Math.max(...at) + 1, (id, row) => each(id, at.map((i) => row[i])));
  }
}

/**
 * Visits since `since` (ms), as {url, title, t, length}; `length` in ms, 0 when the browser recorded none.
 * Throws when the file is not the history of a Chromium browser.
 */
export function readHistoryFile(buffer, since = 0) {
  const db = new Database(buffer);
  const urls = new Map();
  db.read('urls', ['url', 'title', 'hidden'], (id, [url, title, hidden]) => { if (!hidden) urls.set(id, { url, title: title || '' }); });
  const visits = [];
  db.read('visits', ['url', 'visit_time', 'transition', 'visit_duration'], (id, [url, time, transition, duration]) => {
    const t = time / 1000 - EPOCH_1601_MS;
    const page = urls.get(url);
    const type = transition & 255;
    if (page && t >= since && transition & CHAIN_END && type !== SUBFRAME && type !== RELOAD) visits.push({ ...page, t, length: Math.max(0, (duration || 0) / 1000) });
  });
  return visits;
}
