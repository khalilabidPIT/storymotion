/**
 * Content-addressed blob store for deck pictures and thumbnails (002-workspace, research R1,
 * contracts/storage.md). A blob is named by the SHA-256 of its bytes and never changes.
 *
 *   createBlobStore("<dataDir>/blobs")  // files: <dir>/<aa>/<sha256>
 *   createBlobStore(null)               // in memory (tests)
 *
 * Hosted later: one Azure Blob container with the same names, behind the same methods.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const SHA = /^[0-9a-f]{64}$/;

class HashMismatch extends Error {
  constructor() {
    super("the uploaded bytes do not match their SHA-256");
    this.code = "hash_mismatch";
  }
}

const sha256Hex = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function checkName(sha) {
  if (!SHA.test(String(sha))) throw new Error("blob name must be a lower-case SHA-256 hex string");
}

function createBlobStore(dir) {
  if (!dir) {
    const mem = new Map();
    const born = new Map();
    return {
      dir: null,
      put(sha, bytes) {
        checkName(sha);
        if (sha256Hex(bytes) !== sha) throw new HashMismatch();
        if (mem.has(sha)) return false;
        mem.set(sha, Buffer.from(bytes));
        born.set(sha, Date.now());
        return true;
      },
      get: (sha) => (SHA.test(sha) ? mem.get(sha) ?? null : null),
      has: (sha) => mem.has(sha),
      remove: (sha) => void (mem.delete(sha), born.delete(sha)),
      list: () => [...mem.keys()],
      /** Milliseconds since the blob was stored (garbage collection grace period). */
      age: (sha) => (born.has(sha) ? Date.now() - born.get(sha) : Infinity),
    };
  }

  const file = (sha) => path.join(dir, sha.slice(0, 2), sha);
  return {
    dir,
    /** Store bytes under their hash; returns false when already present. */
    put(sha, bytes) {
      checkName(sha);
      if (sha256Hex(bytes) !== sha) throw new HashMismatch();
      const target = file(sha);
      if (fs.existsSync(target)) return false;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // Write then rename: a crash never leaves a half-written blob under its final name.
      const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, target);
      return true;
    },
    get(sha) {
      if (!SHA.test(sha)) return null;
      try {
        return fs.readFileSync(file(sha));
      } catch {
        return null;
      }
    },
    has: (sha) => SHA.test(sha) && fs.existsSync(file(sha)),
    remove(sha) {
      if (!SHA.test(sha)) return;
      fs.rmSync(file(sha), { force: true });
    },
    age(sha) {
      try {
        return Date.now() - fs.statSync(file(sha)).mtimeMs;
      } catch {
        return Infinity;
      }
    },
    /** Every stored hash (used by garbage collection). */
    list() {
      if (!fs.existsSync(dir)) return [];
      const out = [];
      for (const sub of fs.readdirSync(dir)) {
        if (!/^[0-9a-f]{2}$/.test(sub)) continue;
        for (const name of fs.readdirSync(path.join(dir, sub))) if (SHA.test(name)) out.push(name);
      }
      return out;
    },
  };
}

module.exports = { createBlobStore, HashMismatch, sha256Hex, SHA };
