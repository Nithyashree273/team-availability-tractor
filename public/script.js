// Single source of truth for all team members in the frontend
let users = [];

// UI state derived around the single source of truth
let activeFilter = 'all'; // 'all' | 'available' | 'unavailable'
let isLoading = true;
let hasInitialLoadFailed = false;
let errorMessage = '';

// Track user IDs that currently have an in-flight PATCH request
const pendingUserIds = new Set();

// Version counter to prevent older background polls from overwriting newer local edits
let stateVersion = 0;
const userMutationVersions = new Map();

const POLL_INTERVAL_MS = 5000;

// Cached DOM references
const totalCountEl = document.getElementById('total-count');
const availableCountEl = document.getElementById('available-count');
const unavailableCountEl = document.getElementById('unavailable-count');
const syncStatusTextEl = document.getElementById('sync-status-text');
const errorBannerEl = document.getElementById('error-banner');
const errorMessageEl = document.getElementById('error-message');
const retryBtnEl = document.getElementById('retry-btn');
const dismissErrorBtnEl = document.getElementById('dismiss-error-btn');
const loadingStateEl = document.getElementById('loading-state');
const emptyStateEl = document.getElementById('empty-state');
const emptyTitleEl = document.getElementById('empty-title');
const emptyDescriptionEl = document.getElementById('empty-description');
const userListEl = document.getElementById('user-list');
const filterButtons = Array.from(document.querySelectorAll('.filter-btn'));

/**
 * Parse a UTC timestamp (either ISO-8601 "YYYY-MM-DDTHH:MM:SSZ" or
 * SQLite's "YYYY-MM-DD HH:MM:SS") and format it in the user's local time zone.
 */
function formatUtcToLocalTime(utcString) {
  if (!utcString) return 'Unknown';

  const normalizedUtc = utcString.includes('T')
    ? (utcString.endsWith('Z') ? utcString : `${utcString}Z`)
    : `${utcString.replace(' ', 'T')}Z`;

  const date = new Date(normalizedUtc);
  if (Number.isNaN(date.getTime())) {
    return utcString;
  }

  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Filter the single users array according to the active filter button.
 */
function getFilteredUsers() {
  if (activeFilter === 'available') {
    return users.filter((user) => user.is_available);
  }
  if (activeFilter === 'unavailable') {
    return users.filter((user) => !user.is_available);
  }
  return users;
}

/**
 * Build one accessible user card element using textContent (never innerHTML)
 * so user data is always safely rendered as plain text.
 */
function createUserCard(user) {
  const isAvailable = Boolean(user.is_available);
  const isSaving = pendingUserIds.has(user.id);

  const card = document.createElement('article');
  card.className = `user-card ${isAvailable ? 'user-card--available' : 'user-card--unavailable'}`;

  // Top section: name, role, and conditional status badge
  const header = document.createElement('div');
  header.className = 'user-card-header';

  const identity = document.createElement('div');
  const nameEl = document.createElement('h2');
  nameEl.className = 'user-name';
  nameEl.textContent = user.name;

  const roleEl = document.createElement('p');
  roleEl.className = 'user-role';
  roleEl.textContent = user.role;

  identity.append(nameEl, roleEl);

  const badge = document.createElement('span');
  badge.className = `status-badge ${isAvailable ? 'status-badge--available' : 'status-badge--unavailable'}`;
  badge.textContent = isAvailable ? 'Available' : 'Unavailable';

  header.append(identity, badge);

  // Bottom section: local last-updated timestamp and accessible toggle switch
  const footer = document.createElement('div');
  footer.className = 'user-card-footer';

  const updatedEl = document.createElement('span');
  updatedEl.className = 'last-updated';
  updatedEl.textContent = `Updated: ${formatUtcToLocalTime(user.updated_at)}`;

  const toggleId = `toggle-user-${user.id}`;
  const toggleLabel = document.createElement('label');
  toggleLabel.className = `toggle-control ${isSaving ? 'toggle-control--disabled' : ''}`;
  toggleLabel.setAttribute('for', toggleId);

  const toggleStatusText = document.createElement('span');
  toggleStatusText.className = 'toggle-label-text';
  toggleStatusText.textContent = isSaving ? 'Saving...' : (isAvailable ? 'On' : 'Off');

  const switchWrapper = document.createElement('span');
  switchWrapper.className = 'toggle-switch';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.id = toggleId;
  checkbox.className = 'toggle-input';
  checkbox.checked = isAvailable;
  checkbox.disabled = isSaving;
  checkbox.setAttribute('role', 'switch');
  checkbox.setAttribute('aria-checked', String(isAvailable));
  checkbox.setAttribute('aria-label', `Toggle availability for ${user.name}`);

  checkbox.addEventListener('change', () => {
    handleAvailabilityToggle(user.id, checkbox.checked);
  });

  const track = document.createElement('span');
  track.className = 'toggle-track';
  track.setAttribute('aria-hidden', 'true');

  switchWrapper.append(checkbox, track);
  toggleLabel.append(toggleStatusText, switchWrapper);
  footer.append(updatedEl, toggleLabel);

  card.append(header, footer);
  return card;
}

/**
 * Render the entire UI from the single `users` array and UI flags.
 */
function render() {
  // Preserve keyboard focus across periodic re-renders
  const focusedId = document.activeElement ? document.activeElement.id : '';

  // 1. Update summary counts from the full users array
  const total = users.length;
  const availableCount = users.filter((u) => u.is_available).length;
  const unavailableCount = total - availableCount;

  totalCountEl.textContent = String(total);
  availableCountEl.textContent = String(availableCount);
  unavailableCountEl.textContent = String(unavailableCount);

  // 2. Update filter button active states
  for (const btn of filterButtons) {
    const isSelected = btn.dataset.filter === activeFilter;
    btn.classList.toggle('is-active', isSelected);
    btn.setAttribute('aria-pressed', String(isSelected));
  }

  // 3. Error banner conditional rendering
  if (errorMessage) {
    errorMessageEl.textContent = errorMessage;
    errorBannerEl.classList.remove('hidden');
    retryBtnEl.classList.toggle('hidden', !hasInitialLoadFailed);
  } else {
    errorBannerEl.classList.add('hidden');
  }

  // 4. Loading, empty, and card list conditional rendering
  if (isLoading) {
    loadingStateEl.classList.remove('hidden');
    emptyStateEl.classList.add('hidden');
    userListEl.classList.add('hidden');
    userListEl.replaceChildren();
    return;
  }

  loadingStateEl.classList.add('hidden');

  const visibleUsers = getFilteredUsers();
  if (visibleUsers.length === 0) {
    userListEl.classList.add('hidden');
    userListEl.replaceChildren();
    emptyStateEl.classList.remove('hidden');

    if (users.length === 0) {
      emptyTitleEl.textContent = hasInitialLoadFailed ? 'Unable to load team' : 'No team members yet';
      emptyDescriptionEl.textContent = hasInitialLoadFailed
        ? 'Check that the server is running and click Retry above.'
        : 'There are currently no users in the database.';
    } else {
      emptyTitleEl.textContent = `No ${activeFilter} team members`;
      emptyDescriptionEl.textContent = 'Try selecting "All" or another availability filter.';
    }
    return;
  }

  emptyStateEl.classList.add('hidden');
  userListEl.classList.remove('hidden');

  const fragment = document.createDocumentFragment();
  for (const user of visibleUsers) {
    fragment.appendChild(createUserCard(user));
  }
  userListEl.replaceChildren(fragment);

  // Restore focus to the toggle switch if the user had focus on it before re-render
  if (focusedId && focusedId.startsWith('toggle-user-')) {
    const restoredEl = document.getElementById(focusedId);
    if (restoredEl && !restoredEl.disabled) {
      restoredEl.focus({ preventScroll: true });
    }
  }
}

/**
 * Optimistically update a user's availability in the UI, save to the server,
 * and roll back with an error message if saving fails.
 */
async function handleAvailabilityToggle(userId, nextAvailable) {
  if (pendingUserIds.has(userId)) {
    return;
  }

  const targetUser = users.find((u) => u.id === userId);
  if (!targetUser) {
    return;
  }

  const previousAvailable = targetUser.is_available;
  const previousUpdatedAt = targetUser.updated_at;

  // Step 1: Optimistic update + lock this user's toggle while request is in flight
  targetUser.is_available = nextAvailable;
  pendingUserIds.add(userId);
  stateVersion += 1;
  userMutationVersions.set(userId, stateVersion);
  errorMessage = '';
  render();

  try {
    // Step 2: Persist the change to the backend
    const response = await fetch(`/api/users/${userId}/availability`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isAvailable: nextAvailable })
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const serverError = data && data.error ? data.error : `Server returned ${response.status}`;
      throw new Error(serverError);
    }

    // Step 3: Replace with the authoritative user record from the server
    const index = users.findIndex((u) => u.id === userId);
    if (index !== -1) {
      users[index] = data;
    }
  } catch (err) {
    // Step 4: Roll back to the previous state if saving failed
    const index = users.findIndex((u) => u.id === userId);
    if (index !== -1) {
      users[index] = {
        ...users[index],
        is_available: previousAvailable,
        updated_at: previousUpdatedAt
      };
    }
    errorMessage = `Could not update ${targetUser.name} (${err.message}). Reverted to previous state.`;
  } finally {
    // Unlock the toggle and record version so stale polls don't overwrite this result
    pendingUserIds.delete(userId);
    stateVersion += 1;
    userMutationVersions.set(userId, stateVersion);
    render();
  }
}

/**
 * Load all users from the server.
 * When called by the 5-second background poll, preserves any user currently saving
 * or modified after the poll request began.
 */
async function fetchUsers({ isBackgroundPoll = false } = {}) {
  const pollStartVersion = stateVersion;

  if (!isBackgroundPoll) {
    isLoading = true;
    hasInitialLoadFailed = false;
    errorMessage = '';
    render();
  }

  try {
    const response = await fetch('/api/users', { cache: 'no-store' });
    const data = await response.json().catch(() => null);

    if (!response.ok || !Array.isArray(data)) {
      const serverError = data && data.error ? data.error : `Server returned ${response.status}`;
      throw new Error(serverError);
    }

    const existingById = new Map(users.map((u) => [u.id, u]));

    // Merge server state without overwriting toggles that are still saving
    users = data.map((serverUser) => {
      const isSavingNow = pendingUserIds.has(serverUser.id);
      const mutatedAfterPollStarted =
        (userMutationVersions.get(serverUser.id) || 0) > pollStartVersion;

      if ((isSavingNow || mutatedAfterPollStarted) && existingById.has(serverUser.id)) {
        return existingById.get(serverUser.id);
      }
      return serverUser;
    });

    hasInitialLoadFailed = false;
    if (isBackgroundPoll && errorMessage.startsWith('Sync paused:')) {
      errorMessage = '';
    }

    const syncTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    syncStatusTextEl.textContent = `Synced at ${syncTime}`;
  } catch (err) {
    if (!isBackgroundPoll && users.length === 0) {
      hasInitialLoadFailed = true;
      errorMessage = `Failed to load team members (${err.message}).`;
    } else if (isBackgroundPoll) {
      errorMessage = `Sync paused: could not reach server (${err.message}).`;
      syncStatusTextEl.textContent = 'Sync retrying...';
    }
  } finally {
    isLoading = false;
    render();
  }
}

// Filter button click handlers
for (const btn of filterButtons) {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter;
    render();
  });
}

// Retry & dismiss buttons on the error banner
retryBtnEl.addEventListener('click', () => {
  fetchUsers({ isBackgroundPoll: false });
});

dismissErrorBtnEl.addEventListener('click', () => {
  errorMessage = '';
  render();
});

// Initial fetch + automatic 5-second refresh for multi-tab synchronization
fetchUsers({ isBackgroundPoll: false });
setInterval(() => {
  fetchUsers({ isBackgroundPoll: true });
}, POLL_INTERVAL_MS);
