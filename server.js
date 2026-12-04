const path = require('path');
const express = require('express');
const {
  initDatabase,
  getAllUsers,
  updateUserAvailability
} = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Parse incoming JSON request bodies
app.use(express.json());

// Serve static frontend files from the "public" directory
app.use(express.static(path.join(__dirname, 'public')));

/**
 * GET /api/users
 * Returns all team members with is_available as a real JSON boolean.
 */
app.get('/api/users', async (req, res) => {
  try {
    const users = await getAllUsers();
    res.json(users);
  } catch (err) {
    console.error('Database error while fetching users:', err);
    res.status(500).json({ error: 'Database error while loading users.' });
  }
});

/**
 * PATCH /api/users/:id/availability
 * Expects JSON body: { "isAvailable": true } or { "isAvailable": false }
 * Updates the user's availability and updated_at timestamp, returning the updated user.
 */
app.patch('/api/users/:id/availability', async (req, res) => {
  // Validate route parameter :id is a positive integer
  const rawId = req.params.id;
  const userId = Number(rawId);
  if (!Number.isInteger(userId) || userId <= 0 || String(userId) !== rawId) {
    return res.status(400).json({ error: 'User ID must be a positive integer.' });
  }

  // Strictly accept only a real JSON boolean (reject strings, numbers, null, missing)
  if (!req.body || typeof req.body.isAvailable !== 'boolean') {
    return res.status(400).json({
      error: 'Request body must include "isAvailable" as a boolean (true or false).'
    });
  }

  try {
    const updatedUser = await updateUserAvailability(userId, req.body.isAvailable);

    if (!updatedUser) {
      return res.status(404).json({ error: `User with ID ${userId} was not found.` });
    }

    res.json(updatedUser);
  } catch (err) {
    console.error('Database error while updating availability:', err);
    res.status(500).json({ error: 'Database error while updating user availability.' });
  }
});

// Return JSON 404 for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Handle malformed JSON bodies and unexpected Express errors as JSON
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON in request body.' });
  }
  console.error('Unexpected server error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// Initialize the database first, then start listening for HTTP requests
async function startServer() {
  try {
    await initDatabase();
    app.listen(PORT, () => {
      console.log(`Team Availability Tracker running at http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();
