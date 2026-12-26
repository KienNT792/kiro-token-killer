'use strict';
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

// Words that end the name of a sensitive field, such as "password" in DB_PASSWORD or dbPassword.
// Names are compared in lower case with single spaces: "phoneNumber" and "PHONE_NUMBER" become "phone number".
const KEYS = {
  password: ['password', 'passwd', 'pwd', 'pw', 'passphrase', 'passcode', 'db pass', 'user pass', 'mat khau', 'matkhau', 'mật khẩu', 'pin', 'pin code', 'otp', 'otp code'],
  secret: ['secret', 'secret key', 'token', 'api key', 'apikey', 'access key', 'access key id', 'private key', 'encryption key', 'signing key', 'credential', 'credentials', 'authorization', 'cookie', 'set cookie', 'session id', 'jsessionid'],
  phone: ['phone', 'phone number', 'phone no', 'mobile', 'mobile number', 'mobile no', 'telephone', 'msisdn', 'sdt', 'so dien thoai', 'số điện thoại', 'sđt', 'điện thoại'],
  email: ['email', 'email address', 'mail address', 'e mail'],
  address: ['address', 'address line', 'street', 'dia chi', 'diachi', 'địa chỉ'],
  name: ['full name', 'fullname', 'customer name', 'first name', 'last name', 'holder name', 'account name', 'card holder', 'cardholder', 'ho ten', 'hoten', 'họ tên', 'họ và tên'],
  id: ['cccd', 'cmnd', 'cmt', 'national id', 'citizen id', 'identity number', 'identity no', 'id card', 'id number', 'id no', 'passport', 'passport number', 'passport no', 'tax code', 'tax id', 'ma so thue', 'mã số thuế'],
  account: ['account number', 'account no', 'account num', 'bank account', 'so tai khoan', 'số tài khoản', 'stk', 'iban', 'card number', 'card no', 'cardno', 'pan', 'cvv', 'cvc'],
  birthday: ['dob', 'date of birth', 'birth date', 'birthday', 'birthdate', 'ngay sinh', 'ngày sinh'],
};
// Short names that also have harmless meanings: only a number is masked.
const NUMERIC_ONLY = ['pin', 'pin code', 'otp', 'otp code', 'pan', 'cvv', 'cvc', 'id no', 'id number'];
// "server.address" or "ip address" are not postal addresses.
const TECHNICAL_ADDRESS = /(^| )(ip|ipv4|ipv6|mac|server|bind|bound|listen|remote|local|inet|socket|host|memory|base|broker|bootstrap|cluster|node|contract|web) address$/;

const PATTERNS = [
  ['secret', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$(?![\s\S]))/g],
  ['secret', /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g],
  ['secret', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}|\bgithub_pat_\w{30,}|\bglpat-[\w-]{18,}|\bxox[abprs]-[\w-]{10,}|\bsk-[\w-]{20,}|\bAIza[\w-]{35}/g],
  ['secret', /(?<=\b(?:Bearer|Basic) )(?=[\w+/.~-]*[\d+/=.~])[\w+/.~-]{12,}=*/g],
  ['password', /(?<=\b[a-z][a-z\d+.-]{0,30}:\/\/[^\s:/@"']{0,100}:)[^\s/@"']+(?=@)/gi],
  ['email', /(?<![\w.%+-])(?!git@)[\w.%+-]{1,64}@(?:[a-z\d-]{1,63}\.){1,5}[a-z]{2,15}\b(?!\/)/gi],
  ['phone', /(?<![\w.+/-])(?:\+84|84|0)[ .-]?(?:3|5|7|8|9)\d(?:[ .-]?\d){7}(?![\w-]|\.\d)/g, (v) => !/^0[ .-]/.test(v)],
  ['account', /(?<![\w.-])(?:\d[ -]?){14,18}\d(?![\w-]|\.\d)/g, isCard],
  ['address', /(?:(?<![\p{L}\d])\d[\d\p{L}/-]*,?\s+)?(?:(?<!\p{L})(?:đường|phố|ngõ|ngách|hẻm|thôn|ấp|tổ|phường|xã|thị trấn|quận|huyện)[ \t]+[\p{L}\d .]{1,40},?[ \t]*){2,}(?:(?:tp|tỉnh|thành phố)\.?[ \t]*[\p{L} .]{2,30})?/giu],
];

function isCard(value) {
  const digits = value.replace(/\D/g, '');
  if (!/^(4\d{15}|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|35\d{14}|6\d{15}|9704\d{12}(\d{3})?)$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

const words = (name) => name
  .replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .replace(/[^\p{L}\d]+/gu, ' ').trim().toLowerCase();

function buildKeys(extra) {
  const map = new Map();
  for (const source of [KEYS, extra]) for (const [type, names] of Object.entries(source)) for (const n of names) map.set(words(n), type);
  return map;
}

// Returns the type of a field name, or null.
function classify(name, keys) {
  const all = words(name).replace(/( (\d+|prod|uat|sit|dev|test|default|old|new|value|hash|encrypted))+$/, '').split(' ');
  if (TECHNICAL_ADDRESS.test(all.join(' '))) return null;
  for (let n = Math.min(4, all.length); n > 0; n--) {
    const tail = all.slice(-n).join(' ');
    if (keys.has(tail)) return { type: keys.get(tail), numeric: NUMERIC_ONLY.includes(tail) };
  }
  return null;
}

const PLACEHOLDER = /^(\$\{[^}]*\}|\$\w+|\$\(.*|#\{.*|%\w+%|\{\{.*|@[\w.]+@|<[\w -]+>|\*+|x{3,}|\[MASKED.*|null|nil|none|undefined|true|false|)$/i;
const TYPE_NAME = /^(string|number|boolean|any|unknown|str|int|long|char\[\]|text|varchar.*|optional.*|list<.*|required|@\w+.*)$/i;

// Decides whether an unquoted value is program code instead of data.
function isCode(name, value, after, before) {
  // const token = other.value (a literal is not code)
  if (/(^|[\s(])(const|let|var|final|return)\s[^=]*$|[\w)]\.$/.test(before) && /^[A-Za-z_$(/`!][^\s]*(\s|$|[.(])/.test(value) && !/\d/.test(value.split(/[\s.(]/)[0])) return true;
  if (/^(=>|>)/.test(value)) return true;
  if (TYPE_NAME.test(value) || /^(string|number|boolean|any|&\w+)\b *(\||=>|\)|$)/.test(value)) return true;
  if (/^(\{|\[|\(|\/\^)$|^(\{|\[|\() |^\(.*=>|^\/\^.*\/\w*$|^\/.*\/\w*$/.test(value)) return true; // object, list, function, regular expression
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(value) && /^(,\s*$|\s*\|)/.test(after)) return true; // token: node.value,
  if (/^(this\.|self\.|new |await |return |void |function\b|process\.env|System\.|os\.)/.test(value)) return true;
  if (/^[A-Za-z_$][\w$.]*(\(|\[|<|\?\.|::)/.test(value + after)) return true; // getPassword(), map[key]
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(value) && /^\s*(;|\+|\?|&&|\|\||=>|\{)/.test(after)) return true;
  return words(value) === words(name) || words(value).endsWith(` ${words(name)}`) || words(name).endsWith(` ${words(value)}`);
}

// <name><separator><value>, for key=value, YAML, JSON, Java and TypeScript literals, and command options.
const FIELD = /(?<![\p{L}\d_$.-])(-D|--?|)(["']?)((?:mật khẩu|số điện thoại|điện thoại|địa chỉ|họ và tên|họ tên|ngày sinh|số tài khoản|mã số thuế|[\p{L}_][\p{L}\d_]*(?:[.-][\p{L}\d_]+)*|(?:full|first|last|customer|phone|mobile|account|card|tax|passport|identity) (?:name|number|no|code)|date of birth))(\\?["']?\]?)([ \t]*(?:=>|->|:=|[=:])[ \t]*|[ \t]+)(?=[^\s=:])/giu;
const WINDOW = 4096; // characters of a line that are examined at once, so that very long lines stay fast

function maskFields(text, keys, hit) {
  let out = '';
  let last = 0;
  let lineEnd = -1;
  FIELD.lastIndex = 0;
  for (let m = FIELD.exec(text); m; m = FIELD.exec(text)) {
    const [all, dash, , name, , sep] = m;
    const spaceOnly = !/[=:>]/.test(sep);
    const arrow = sep.includes('=>') && !/^\\?["']/.test(text.slice(m.index + all.length, m.index + all.length + 2)); // token => token.value
    // "Unexpected token: x" is a compiler message.
    const kind = /(unexpected|illegal|invalid|expected) $/i.test(text.slice(Math.max(0, m.index - 12), m.index)) ? null : classify(name, keys);
    // "--password value" and "CCCD 0123..." have no separator; other words need one.
    // lastSignificantToken = "}" is a parser token: a quoted secret has letters or digits.
    if (!kind || arrow || (spaceOnly && !(dash.startsWith('--') || (kind.type === 'id' && /^\d/.test(text.slice(m.index + all.length)))))) {
      FIELD.lastIndex = m.index + Math.max(1, all.length - sep.length);
      continue;
    }
    const start = m.index + all.length;
    if (lineEnd < start) lineEnd = text.indexOf('\n', start) < 0 ? text.length : text.indexOf('\n', start);
    const rest = text.slice(start, Math.min(lineEnd, start + WINDOW));
    const quote = /^(\\?["'`])/.exec(rest);
    let from = 0;
    let length;
    const before = text.slice(Math.max(0, m.index - 300), m.index).replace(/^[\s\S]*\n/, '');
    let config = false; // a line such as "DB_PASSWORD=value", which is never program code
    if (quote) {
      from = quote[1].length;
      const body = rest.slice(from);
      const end = quote[1].length === 2 ? body.indexOf(quote[1]) : new RegExp(`(?<!\\\\)${quote[1]}`).exec(body)?.index ?? -1;
      length = end < 0 ? body.length : end;
    } else {
      const alone = /^(.*:\d+:)?(\d+:)?[ \t+-]*(export |set |\[\w+\] )*$/i.test(before) && !dash;
      config = alone && sep === '=' && !/[,;({]\s*$/.test(rest);
      const free = ['address', 'name', 'birthday'].includes(kind.type) || /^(authorization|cookie|set cookie)$/.test(words(name));
      if (spaceOnly) length = /^\S*?(?=[,;)]?(\s|$))/.exec(rest)[0].length;
      else if (kind.numeric) length = /^\d*/.exec(rest)[0].length;
      else if (alone && !/;\s*$/.test(rest)) length = rest.replace(/\s+(#|\/\/).*$/, '').replace(/[ \t]+[\w.-]+=\S.*$/, '').trimEnd().length;
      else if (free) length = /^.*?(?=[ \t]*[,;|&][ \t]*["']?[\p{L}_][\p{L}\d_.-]*["']?[ \t]*[=:]|[)}\]"<]|;?\s*$)/u.exec(rest)[0].length;
      else length = /^[^\s,;)}\]&"'<|]*/.exec(rest)[0].length;
    }
    const value = rest.slice(from, from + length);
    if (from + length === rest.length) length = lineEnd - start - from; // also hides what is behind the window
    const after = rest.slice(from + length, from + length + 200);
    const skip = PLACEHOLDER.test(quote ? value : value.replace(/,$/, '')) || (kind.numeric && !/^\d[\d -]*$/.test(value)) || (!quote && !config && isCode(name, value.replace(/,$/, ''), value.endsWith(',') ? ',' : after, before))
      || (kind.type === 'secret' && quote && !/[\p{L}\d]/u.test(value))
      || (kind.type === 'address' && /^(\/|https?:|[\d.:]+$|\[|localhost|0x)/.test(value));
    if (!skip) {
      out += text.slice(last, start + from) + hit(kind.type);
      last = start + from + length;
    }
    FIELD.lastIndex = Math.max(start + from + (skip ? 0 : length), m.index + 1);
  }
  return out + text.slice(last);
}

// put("password", "value"), name="password" value="value", and the same with single quotes
const PAIR = /(["'])([\p{L}_][\p{L}\d_.-]{1,60})\1((?:,[ \t]*|[ \t]+(?:value|content)[ \t]*=[ \t]*))(["'])([^"'\n]+)(?=\4)/gu;

function maskPairs(text, keys, hit) {
  return text.replace(PAIR, (all, q, name, sep, quote, value) => {
    const kind = classify(name, keys);
    // ["phone", "email"] is a list of names.
    if (!kind || PLACEHOLDER.test(value) || TYPE_NAME.test(value) || classify(value, keys) || (kind.numeric && !/^\d+$/.test(value))) return all;
    if (sep.startsWith(',') && /^[a-z]+$/i.test(value)) return all; // ("password", "required")
    return `${q}${name}${q}${sep}${quote}${hit(kind.type)}`;
  });
}

// <password>value</password>
const XML_FIELD = /(<([\w.-]+)(?:\s[^<>]*)?>)([^<>]+)(?=<\/\2>)/g;

function maskXml(text, keys, hit) {
  return text.replace(XML_FIELD, (all, open, name, value) => {
    const kind = classify(name, keys);
    if (!kind || PLACEHOLDER.test(value.trim()) || (kind.numeric && !/^\d+$/.test(value.trim()))) return all;
    return open + hit(kind.type) + '\n'.repeat(value.split('\n').length - 1);
  });
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Reads KEY=value lines of an .env file.
function envFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return [...text.matchAll(/^\s*(?:export\s+)?([\w.]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]);
}

// Values of sensitive environment variables and .env entries. They are masked wherever they appear.
function secretValues(ctx, keys) {
  let files = [];
  try { files = fs.readdirSync(ctx.cwd).filter((n) => /^\.env(\.|$)/.test(n)); } catch { /* no folder */ }
  const entries = [...Object.entries(ctx.env), ...files.flatMap((n) => envFile(path.join(ctx.cwd, n)))];
  const values = new Map();
  for (const [name, value] of entries) {
    const kind = classify(name, keys);
    if (!kind || !value || value.length < 6 || PLACEHOLDER.test(value)) continue;
    if (/^[a-z]+$/i.test(value) && value.length < 12) continue; // "postgres" would also hide harmless text
    values.set(value, kind.type);
  }
  return [...values].sort((a, b) => b[0].length - a[0].length);
}

// Additional company rules from masking.json. They can only add rules. An invalid file stops ktk,
// because running with missing rules could show sensitive data.
function loadRules(ctx) {
  const file = path.join(ctx.dataDir, 'masking.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { keys: {}, patterns: [] };
    throw new Error(`cannot read ${file}: ${e.code}`);
  }
  try {
    const { keys = {}, patterns = [] } = JSON.parse(text.replace(/^\uFEFF/, ''));
    const valid = (type) => { if (typeof type !== 'string' || !/^[a-z][a-z-]*$/.test(type)) throw new Error(`invalid type "${type}"`); return type; };
    for (const [type, names] of Object.entries(keys)) {
      valid(type);
      if (!Array.isArray(names) || !names.every((n) => typeof n === 'string' && words(n))) throw new Error(`keys.${type} must be a list of names`);
    }
    return {
      keys,
      patterns: patterns.map(({ type, regex, ignoreCase }) => {
        const re = new RegExp(regex, ignoreCase ? 'giu' : 'gu');
        if (typeof regex !== 'string' || re.test('')) throw new Error(`pattern for "${type}" is missing or matches empty text`);
        return [valid(type), new RegExp(re.source, re.flags)];
      }),
    };
  } catch (e) { throw new Error(`invalid ${file}: ${e.message}; no command is run without the masking rules`); }
}

// Counts the masked values in the text that is shown.
function countMasked(text, counts = new Map()) {
  for (const [, type] of text.matchAll(/\[MASKED:([a-z-]+)\]/g)) counts.set(type, (counts.get(type) || 0) + 1);
  return counts;
}

// One short line for the agent, or ''.
const notice = (counts) => (counts.size ? `[ktk: masked ${[...counts].map(([type, n]) => `${type} x${n}`).join(', ')}]` : '');

// Adds the notice to a finished output.
function withNotice(text) {
  const line = notice(countMasked(text));
  return line ? `${text}\n${line}` : text;
}

// mask(text) replaces sensitive data with [MASKED:<type>] and keeps the number of lines.
function createMasker(ctx) {
  const rules = loadRules(ctx);
  const keys = buildKeys(rules.keys);
  const values = secretValues(ctx, keys);
  const valueTypes = new Map(values);
  const valueRegex = values.length ? new RegExp(values.map(([v]) => escape(v)).join('|'), 'g') : null;
  const hit = (type) => `[MASKED:${type}]`;
  const mask = (text) => {
    let out = maskFields(maskPairs(maskXml(text, keys, hit), keys, hit), keys, hit);
    if (valueRegex) out = out.replace(valueRegex, (v) => hit(valueTypes.get(v)));
    for (const [type, regex, check] of [...PATTERNS, ...rules.patterns]) {
      out = out.replace(regex, (v) => {
        if (check && !check(v)) return v;
        return hit(type) + '\n'.repeat(v.split('\n').length - 1) + (/\s$/.test(v) && !v.includes('\n') ? ' ' : '');
      });
    }
    return out;
  };
  return { mask, ruleCount: Object.keys(rules.keys).length + rules.patterns.length };
}

// Masks a stream line by line. Private keys that span lines stay hidden until their end line.
class LineMasker {
  constructor(masker, write, counts) { this.masker = masker; this.write = write; this.counts = counts; this.decoder = new StringDecoder('utf8'); this.rest = ''; this.inKey = false; }

  add(chunk) {
    this.rest += this.decoder.write(chunk);
    const end = Math.max(this.rest.lastIndexOf('\n'), this.rest.lastIndexOf('\r')) + 1;
    if (end === 0) return;
    this.emit(this.rest.slice(0, end));
    this.rest = this.rest.slice(end);
  }

  end() { this.emit(this.rest + this.decoder.end()); this.rest = ''; }

  emit(text) {
    if (!text) return;
    let body = text;
    if (this.inKey) {
      const m = /-----END [A-Z ]*PRIVATE KEY-----/.exec(body);
      if (!m) return;
      body = body.slice(m.index + m[0].length).replace(/^\r?\n/, '');
      this.inKey = false;
    }
    const begin = body.lastIndexOf('-----BEGIN ');
    if (begin >= 0 && /^-----BEGIN [A-Z ]*PRIVATE KEY-----(?![\s\S]*-----END )/.test(body.slice(begin))) this.inKey = true;
    const masked = this.masker.mask(body);
    countMasked(masked, this.counts);
    this.write(masked);
  }
}

module.exports = { createMasker, LineMasker, notice, withNotice };
