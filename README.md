# Team Availability Tracker

A full-stack Team Availability Tracker web application built with **Node.js**, **Express**, **SQLite (`sqlite3`)**, and **vanilla HTML/CSS/JavaScript**. It demonstrates conditional rendering, optimistic UI updates with rollback, and multi-tab state synchronization.

## Project Structure

```text
team-availability-tractor/
├── db.js               # SQLite connection, schema creation, seeding, and parameterized queries
├── server.js           # Express server, static hosting, and JSON REST API
├── package.json        # Dependencies and npm start script
├── .gitignore          # Ignores node_modules, database files, and .env
├── README.md           # Project setup, API docs, and state-sync explanation
└── public/
    ├── index.html      # Dashboard markup
    ├── style.css       # Responsive layout and conditional status styles
    └── script.js       # Single source of truth, optimistic updates, rollback, and 5s polling
```

## Setup & Running Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```
   *(On Windows PowerShell if script execution is restricted, run `npm.cmd install`.)*

2. **Start the server:**
   ```bash
   npm start
   ```
   By default, the server runs on port `3000`. You can override this with the `PORT` environment variable:
   ```bash
   PORT=4000 npm start
   ```

3. **Open the dashboard:**
   Visit [http://localhost:3000](http://localhost:3000) in your browser.

   On first startup, `db.js` automatically creates `availability.db`, creates the `users` table, and seeds 8 sample team members if the table is empty. Restarting the server preserves existing data without duplicating or resetting rows.

## Database Schema (`users`)

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` |
| `name` | `TEXT` | `NOT NULL UNIQUE` |
| `role` | `TEXT` | `NOT NULL` |
| `is_available` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (is_available IN (0, 1))` |
| `updated_at` | `TEXT` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` (stored in UTC) |

## API Documentation

All API responses (including validation and server errors) are returned as JSON.

### `GET /api/users`

Returns all team members ordered by `id`, with `is_available` converted to a real JSON boolean (`true` or `false`) and `updated_at` formatted as UTC ISO-8601.

**Response (`200 OK`):**
```json
[
  {
    "id": 1,
    "name": "Alice Johnson",
    "role": "Engineering Manager",
    "is_available": true,
    "updated_at": "2026-12-04T06:16:14Z"
  }
]
```

### `PATCH /api/users/:id/availability`

Updates a user's availability boolean and refreshes `updated_at` to the current UTC timestamp.

**Request Body:**
```json
{
  "isAvailable": false
}
```

**Responses:**
- `200 OK`: Returns the updated user JSON object.
- `400 Bad Request`: Returned if `:id` is not a positive integer, the JSON body is malformed, or `isAvailable` is not a real boolean (`true`/`false`).
- `404 Not Found`: Returned if no user exists with the given `:id`.
- `500 Internal Server Error`: Returned if a database error occurs.

## How State Stays in Sync

1. **Single Source of Truth (`users` array):**
   In `public/script.js`, all dashboard UI (summary counts, filter counts/results, status badges, card styles, timestamps, and toggle positions) is rendered from one `users` array via `render()`.

2. **Optimistic Updates & Per-User Locking:**
   When a user clicks or presses Space on a toggle:
   - The previous state (`is_available` and `updated_at`) is saved for potential rollback.
   - `users` is updated immediately and `render()` refreshes the UI without waiting for the network.
   - That user's `id` is added to `pendingUserIds`, disabling their toggle until the `PATCH` request completes so double-clicks cannot send conflicting updates.

3. **Automatic Rollback on Failure:**
   If the `PATCH` request fails (network error or non-2xx HTTP status), the frontend restores the previous `is_available` and `updated_at` values in `users`, displays an error banner explaining what happened, and re-renders.

4. **5-Second Polling Without Overwriting In-Flight Edits:**
   Every 5 seconds, `fetchUsers({ isBackgroundPoll: true })` fetches `GET /api/users` so changes made in another browser tab appear automatically.
   - Before merging server rows into `users`, it checks `pendingUserIds` and `userMutationVersions` (compared against the `stateVersion` captured when the poll began).
   - Any user whose toggle is currently saving—or whose save completed after the poll request started—keeps its local state rather than being overwritten by stale poll data.
