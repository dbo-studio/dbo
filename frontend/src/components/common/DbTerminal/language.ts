import type { AutoCompleteType } from '@/types';
import {
  CHAIN,
  METHODS,
  QUERY_OPERATORS,
  SHELL,
  STAGES,
  UPDATE_OPERATORS
} from '@/components/base/MongoEditor/mongoTerms';
import { SQL_KEYWORDS } from '@/components/base/SqlEditor/helpers/constants';
import { getSqlFunctions } from '@/components/base/SqlEditor/helpers/sqlParser';
import { cyan, dim, green, magenta, yellow } from './format';

export type TerminalLanguage = 'sql' | 'mongo' | 'redis' | 'elastic';

/** What completion knows about the connection. */
export type TerminalSchema = Partial<AutoCompleteType> & {
  /** MongoDB: the database chosen with `use` in this terminal; undefined until one is. */
  database?: string;
  /** MongoDB: known fields of a collection; undefined while they load. */
  fields?: (collection: string) => string[] | undefined;
};

export type Completion = { word: string; options: string[] };

const BUILTINS = ['help', 'clear'];

// The commands the server lets the terminal run (see readCommands/blockedCommands in the Redis driver).
const REDIS_COMMANDS =
  'APPEND BITCOUNT COPY DBSIZE DECR DECRBY DEL DUMP ECHO EXISTS EXPIRE EXPIREAT FLUSHALL FLUSHDB GEOADD GEODIST GEOPOS GEOSEARCH GET GETBIT GETDEL GETRANGE GETSET HDEL HEXISTS HGET HGETALL HINCRBY HKEYS HLEN HMGET HSCAN HSET HSETNX HVALS INCR INCRBY INCRBYFLOAT INFO LINDEX LINSERT LLEN LPOP LPUSH LRANGE LREM LSET LTRIM MEMORY MGET MSET OBJECT PERSIST PEXPIRE PFADD PFCOUNT PING PTTL PUBLISH PUBSUB RANDOMKEY RENAME RPOP RPUSH SADD SCAN SCARD SDIFF SELECT SET SETBIT SETEX SETNX SINTER SISMEMBER SMEMBERS SMOVE SPOP SRANDMEMBER SREM SSCAN STRLEN SUNION TIME TTL TYPE UNLINK XADD XDEL XINFO XLEN XRANGE XREVRANGE XTRIM ZADD ZCARD ZCOUNT ZINCRBY ZRANGE ZRANGEBYSCORE ZRANK ZREM ZREVRANGE ZSCAN ZSCORE'.split(
    ' '
  );

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD'];
const ELASTIC_APIS = '_search _count _mapping _settings _alias _stats _refresh _cat/indices _cat/shards _cat/nodes _cat/aliases _cluster/health _cluster/settings _tasks'.split(' '); // prettier-ignore

const SQL_WORDS = [...new Set([...SQL_KEYWORDS.flatMap((k) => k.split(' ')), 'EXPLAIN', 'WITH', 'RETURNING', 'DESC', 'ASC', 'BEGIN', 'COMMIT', 'ROLLBACK', 'TRUNCATE', 'PRIMARY', 'KEY', 'DEFAULT', 'REFERENCES', 'USING'])]; // prettier-ignore
const SQL_FUNCTION_NAMES = getSqlFunctions().map((f) => f.label);
const SQL_HIGHLIGHT = new Set([...SQL_WORDS, ...SQL_FUNCTION_NAMES]);
const REDIS_HIGHLIGHT = new Set(REDIS_COMMANDS);

// string | comment (SQL) | $operator | number | word
const TOKEN =
  /("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`[^`]*`?)|(--.*)|(\$\w+)|(\b\d+(?:\.\d+)?\b)|([\p{L}_][\p{L}\p{N}_]*)/gu;
const MONGO_WORDS = new Set(['db', 'use', 'show', 'true', 'false', 'null', 'new']);

/** Adds ANSI colors to an input line. The visible text never changes, so cursor columns stay valid. */
export function highlight(line: string, language: TerminalLanguage): string {
  return line.replace(TOKEN, (token, text, comment, operator, number, word, offset: number) => {
    if (text) return green(token);
    if (comment) return language === 'sql' ? dim(token) : token;
    if (operator) return language === 'mongo' ? magenta(token) : token;
    if (number) return yellow(token);
    if (!word) return token;
    if (language === 'redis') {
      return !line.slice(0, offset).trim() && REDIS_HIGHLIGHT.has(token.toUpperCase()) ? cyan(token) : token;
    }
    if (language === 'elastic') {
      return !line.slice(0, offset).trim() && HTTP_METHODS.includes(token) ? cyan(token) : token;
    }
    if (language === 'sql') return SQL_HIGHLIGHT.has(token.toUpperCase()) ? cyan(token) : token;
    const isMethod = line[offset - 1] === '.' && line[offset + token.length] === '(';
    return isMethod || MONGO_WORDS.has(token) ? cyan(token) : token;
  });
}

/** Inside a string literal nothing is offered. */
const inString = (text: string): boolean =>
  /["'`]/.test(text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`/g, ''));

function mongoOptions(before: string, schema: TerminalSchema): string[] {
  const names = (schema.tables ?? []).map((t): [string, string] => {
    const slash = t.indexOf('/');
    return [t.slice(0, slash), t.slice(slash + 1)];
  });

  if (/^\s*use\s+$/.test(before)) return schema.databases ?? [];
  if (/^\s*show\s+$/.test(before)) return ['collections', 'dbs'];
  if (/\bdb\.$/.test(before)) {
    // `db.<name>` cannot address a name holding a dot or space; those need getCollection("…").
    return names
      .filter(([db, c]) => (!schema.database || db === schema.database) && /^[^.\s(]+$/.test(c))
      .map(([, c]) => c);
  }
  if (/\bdb\.[^.\s(]+\.$/.test(before)) return METHODS.map(([label]) => label);
  if (/\)\s*\.$/.test(before)) return CHAIN.map(([label]) => label);

  const call = [...before.matchAll(/\bdb\.([^.\s(]+)\.(\w+)\(/g)].at(-1);
  if (call) {
    const operators = call[2] === 'aggregate' ? [...STAGES, ...QUERY_OPERATORS] : call[2].startsWith('update') ? [...UPDATE_OPERATORS, ...QUERY_OPERATORS] : QUERY_OPERATORS; // prettier-ignore
    return [...(schema.fields?.(call[1]) ?? []), ...operators];
  }

  return before.trim() ? [] : ['db', ...SHELL.map((s) => s.trim()), ...BUILTINS];
}

function sqlOptions(before: string, word: string, statement: string, schema: TerminalSchema): string[] {
  const columns = schema.columns ?? {};
  const tables = [...(schema.tables ?? []), ...(schema.views ?? [])];

  // `users.` or, for `FROM users u`, `u.`; after a schema name the tables are offered.
  const owner = /(\w+)["`\]]?\.["`[]?$/.exec(before)?.[1];
  if (owner) {
    const alias = new RegExp(`\\b(\\w+)["\`\\]]?\\s+(?:as\\s+)?${owner}\\b`, 'gi');
    const table = columns[owner] ? owner : [...statement.matchAll(alias)].map((m) => m[1]).find((t) => columns[t]);
    if (table) return columns[table];
    return schema.schemas?.includes(owner) || schema.databases?.includes(owner) ? tables : [];
  }

  // Keywords follow the case being typed.
  const lower = word !== '' && word === word.toLowerCase();
  const terms = [...SQL_WORDS, ...SQL_FUNCTION_NAMES].map((k) => (lower ? k.toLowerCase() : k));
  const used = Object.keys(columns).filter((t) => new RegExp(`\\b${t.replace(/\W/g, '\\$&')}\\b`).test(statement));
  const names = [...tables, ...(schema.schemas ?? []), ...(schema.databases ?? [])];

  if (/\b(from|join|into|update|table|describe|desc)\s+$/i.test(before)) return names;
  return [...used.flatMap((t) => columns[t]), ...terms, ...names, ...(statement.trim() === word ? BUILTINS : [])];
}

/** Options for the word that ends at the cursor. `pending` is the SQL already entered on earlier lines. */
export function complete(
  line: string,
  cursor: number,
  language: TerminalLanguage,
  schema: TerminalSchema,
  pending = ''
): Completion {
  const head = line.slice(0, cursor);
  const word = /[$\p{L}\p{N}_]*$/u.exec(head)?.[0] ?? '';
  const before = head.slice(0, head.length - word.length);
  if (inString(before)) return { word, options: [] };

  let options: string[];
  if (language === 'elastic') {
    if (!before.trim()) options = [...HTTP_METHODS, ...BUILTINS];
    else options = before.endsWith('/') ? [...(schema.tables ?? []), ...ELASTIC_APIS] : [];
  } else if (language === 'mongo') options = mongoOptions(before, schema);
  else if (language === 'sql') options = sqlOptions(before, word, pending + line, schema);
  else if (before.trim()) options = [];
  else options = [...(word && word === word.toLowerCase() ? REDIS_COMMANDS.map((c) => c.toLowerCase()) : REDIS_COMMANDS), ...BUILTINS]; // prettier-ignore

  const typed = word.toLowerCase();
  // Names come from the server: one with a control character is not offered.
  return {
    word,
    options: [...new Set(options)].filter((o) => o.toLowerCase().startsWith(typed) && !/\p{Cc}/u.test(o))
  };
}
