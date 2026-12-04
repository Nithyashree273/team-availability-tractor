const path = require('path');
const sqlite3 = require('sqlite3').verbose();

// Store the SQLite database file in the project root directory
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'availability.db');

// Open a single shared connection to the SQLite database
const db = new sqlite3.Database(DB_PATH, (err) => {
  if (err) {
    console.error('Failed to connect to SQLite database:', err.message);
  }
});

// 8 sample team members with varied roles for initial seeding
const SEED_USERS = [
  { name: 'Alice Johnson', role: 'Engineering Manager', isAvailable: 1 },
  { name: 'Brian Chen', role: 'Backend Developer', isAvailable: 1 },
  { name: 'Clara Martinez', role: 'Frontend Developer', isAvailable: 0 },
  { name: 'David Patel', role: 'DevOps Engineer', isAvailable: 1 },
  { name: 'Elena Rostova', role: 'UX Designer', isAvailable: 0 },
  { name: 'Farhan Ali', role: 'QA Engineer', isAvailable: 1 },
  { name: 'Grace Kim', role: 'Product Manager', isAvailable: 0 },
  { name: 'Henry Okafor', role: 'Data Analyst', isAvailable: 1 }
];

// Promise wrappers around sqlite3 callback methods so server routes can use async/await
function runQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) {
        reject(err);
        return;
      }
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function getQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row);
    });
  });
}

function allQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows);
    });
  });
}

/**
 * Convert a raw SQLite user row into the JSON shape expected by the API:
 * - is_available becomes a real JavaScript boolean (true/false instead of 1/0)
 * - updated_at is normalized to ISO-8601 UTC ("YYYY-MM-DDTHH:MM:SSZ")
 */
function formatUserRow(row) {
  if (!row) return null;

  // SQLite CURRENT_TIMESTAMP returns "YYYY-MM-DD HH:MM:SS" in UTC without a "Z"
  const utcIsoTimestamp = row.updated_at.includes('T')
    ? row.updated_at
    : `${row.updated_at.replace(' ', 'T')}Z`;

  return {
    id: row.id,
    name: row.name,
    role: row.role,
    is_available: row.is_available === 1,
    updated_at: utcIsoTimestamp
  };
}

/**
 * Create the users table if it does not exist yet, and seed 8 sample users
 * only when the table is completely empty.
 */
async function initDatabase() {
  await runQuery(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      is_available INTEGER NOT NULL DEFAULT 0 CHECK (is_available IN (0, 1)),
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const countRow = await getQuery('SELECT COUNT(*) AS count FROM users');

  if (countRow.count === 0) {
    const insertSql = 'INSERT INTO users (name, role, is_available) VALUES (?, ?, ?)';
    for (const user of SEED_USERS) {
      await runQuery(insertSql, [user.name, user.role, user.isAvailable]);
    }
    console.log(`Seeded ${SEED_USERS.length} sample users into the database.`);
  }
}

/**
 * Fetch all users ordered by ID ascending.
 */
async function getAllUsers() {
  const rows = await allQuery(
    'SELECT id, name, role, is_available, updated_at FROM users ORDER BY id ASC'
  );
  return rows.map(formatUserRow);
}

/**
 * Fetch a single user by ID, or return null if not found.
 */
async function getUserById(id) {
  const row = await getQuery(
    'SELECT id, name, role, is_available, updated_at FROM users WHERE id = ?',
    [id]
  );
  return formatUserRow(row);
}

/**
 * Update a user's availability boolean and UTC timestamp.
 * Returns the updated user object, or null if no user matches the given ID.
 */
async function updateUserAvailability(id, isAvailable) {
  const numericValue = isAvailable ? 1 : 0;

  const result = await runQuery(
    'UPDATE users SET is_available = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [numericValue, id]
  );

  if (result.changes === 0) {
    return null;
  }

  return getUserById(id);
}

module.exports = {
  db,
  initDatabase,
  getAllUsers,
  getUserById,
  updateUserAvailability
};
