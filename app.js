const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const app = express();
const PORT = process.env.PORT || 5000;
const DATA_FILE = path.join(__dirname, 'data', 'store.json');
const PRIORITIES = ['High', 'Medium', 'Low'];
const CATEGORIES = ['Work', 'Personal', 'Study', 'Shopping'];

function ensureDataFile() {
  const dataDir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ users: [], tasks: [] }, null, 2));
  }
}

function loadStore() {
  ensureDataFile();
  let store = { users: [], tasks: [] };
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    store = parsed && typeof parsed === 'object' ? parsed : store;
  } catch (error) {
    // If store parsing fails, keep server running with a safe default structure.
    store = { users: [], tasks: [] };
  }

  if (!Array.isArray(store.users)) {
    store.users = [];
  }
  if (!Array.isArray(store.tasks)) {
    store.tasks = [];
  }

  let changed = false;

  for (const task of store.tasks || []) {
    if ((task.notes === undefined || task.notes === null || task.notes === '') && typeof task.description === 'string' && task.description.trim()) {
      task.notes = task.description.trim();
      changed = true;
    }
  }

  if (changed) {
    saveStore(store);
  }

  return store;
}

function saveStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function isValidDueDate(value) {
  if (!value) {
    return true;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
}

function normalizeTaskInput(body) {
  const text = (body.text || '').trim();
  const notes = (body.notes || body.description || '').trim();
  const dueDate = (body.dueDate || '').trim();
  const priority = (body.priority || '').trim();
  const category = (body.category || '').trim();
  return { text, notes, dueDate, priority, category };
}

function getTaskListForUser(store, userId) {
  return store.tasks
    .filter((task) => task.userId === userId)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function filterTasksByQuery(tasks, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) {
    return tasks;
  }
  return tasks.filter((task) => {
    const text = (task.text || '').toLowerCase();
    const notes = (task.notes || '').toLowerCase();
    const category = (task.category || '').toLowerCase();
    const priority = (task.priority || '').toLowerCase();
    return text.includes(q) || notes.includes(q) || category.includes(q) || priority.includes(q);
  });
}

function buildProgress(tasks) {
  const total = tasks.length;
  const completed = tasks.filter((task) => task.completed).length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  return { total, completed, percent };
}

function renderTasksPage(res, options) {
  res.render('tasks', {
    tasks: options.tasks,
    error: options.error || null,
    priorities: PRIORITIES,
    categories: CATEGORIES,
    formData: options.formData || { text: '', notes: '', dueDate: '', priority: 'Medium', category: 'Personal' },
    progress: options.progress || buildProgress(options.tasks || []),
    searchQuery: options.searchQuery || ''
  });
}

function authRequired(req, res, next) {
  if (!req.session.userId) {
    return res.redirect('/login');
  }
  next();
}

function guestOnly(req, res, next) {
  if (req.session.userId) {
    return res.redirect('/tasks');
  }
  next();
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'change-this-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax' }
  })
);

app.use((req, res, next) => {
  const store = loadStore();
  const currentUser = store.users.find((u) => u.id === req.session.userId) || null;
  res.locals.currentUser = currentUser;
  next();
});

app.get('/', (req, res) => {
  if (req.session.userId) {
    return res.redirect('/tasks');
  }
  return res.redirect('/login');
});

app.get('/__health', (req, res) => {
  res.json({ ok: true, app: 'task-manager', hasEditRoute: true, port: PORT });
});

app.get('/signup', guestOnly, (req, res) => {
  res.render('signup', { error: null });
});

app.post('/signup', guestOnly, (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const username = (req.body.username || '').trim();
    const password = (req.body.password || '').trim();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!email || !username || !password) {
      return res.status(400).render('signup', { error: 'Email, username, and password are required.' });
    }

    if (!emailPattern.test(email)) {
      return res.status(400).render('signup', { error: 'Please provide a valid email address.' });
    }

    if (password.length < 6) {
      return res.status(400).render('signup', { error: 'Password must be at least 6 characters long.' });
    }

    const store = loadStore();
    const normalizedUsername = username.toLowerCase();
    const usernameExists = (store.users || []).some(
      (u) => String(u.username || '').toLowerCase() === normalizedUsername
    );
    if (usernameExists) {
      return res.status(400).render('signup', { error: 'Username already exists.' });
    }
    const emailExists = (store.users || []).some(
      (u) => String(u.email || '').toLowerCase() === email
    );
    if (emailExists) {
      return res.status(400).render('signup', { error: 'Email already exists.' });
    }

    const user = {
      id: randomUUID(),
      email,
      username,
      passwordHash: bcrypt.hashSync(password, 10),
      createdAt: new Date().toISOString()
    };

    store.users.push(user);
    saveStore(store);

    return res.redirect('/login');
  } catch (error) {
    console.error('Signup error:', error);
    return res.status(500).render('signup', { error: 'Internal server error. Please try again.' });
  }
});

app.get('/login', guestOnly, (req, res) => {
  res.render('login', { error: null });
});

app.post('/login', guestOnly, (req, res) => {
  const credential = (req.body.credential || '').trim().toLowerCase();
  const password = (req.body.password || '').trim();

  const store = loadStore();
  const user = (store.users || []).find(
    (u) =>
      String(u.username || '').toLowerCase() === credential ||
      String(u.email || '').toLowerCase() === credential
  );

  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).render('login', { error: 'Invalid username or password.' });
  }

  req.session.userId = user.id;
  return res.redirect('/tasks');
});

app.post('/logout', authRequired, (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

app.get('/tasks', authRequired, (req, res) => {
  const store = loadStore();
  const allTasks = getTaskListForUser(store, req.session.userId);
  const searchQuery = (req.query.q || '').trim();
  const tasks = filterTasksByQuery(allTasks, searchQuery);
  renderTasksPage(res, { tasks, error: null, searchQuery, progress: buildProgress(allTasks) });
});

app.post('/tasks', authRequired, (req, res) => {
  const input = normalizeTaskInput(req.body);
  const store = loadStore();

  if (!input.text) {
    const tasks = getTaskListForUser(store, req.session.userId);
    res.status(400);
    return renderTasksPage(res, { tasks, error: 'Task cannot be empty.', formData: input });
  }

  if (!PRIORITIES.includes(input.priority)) {
    const tasks = getTaskListForUser(store, req.session.userId);
    res.status(400);
    return renderTasksPage(res, { tasks, error: 'Please choose a valid priority.', formData: input });
  }

  if (!CATEGORIES.includes(input.category)) {
    const tasks = getTaskListForUser(store, req.session.userId);
    res.status(400);
    return renderTasksPage(res, { tasks, error: 'Please choose a valid category.', formData: input });
  }

  if (!isValidDueDate(input.dueDate)) {
    const tasks = getTaskListForUser(store, req.session.userId);
    res.status(400);
    return renderTasksPage(res, { tasks, error: 'Please choose a valid due date.', formData: input });
  }

  store.tasks.push({
    id: randomUUID(),
    userId: req.session.userId,
    text: input.text,
    notes: input.notes || null,
    dueDate: input.dueDate || null,
    priority: input.priority,
    category: input.category,
    completed: false,
    createdAt: new Date().toISOString()
  });

  saveStore(store);
  return res.redirect('/tasks');
});

app.get('/tasks/:id/edit', authRequired, (req, res) => {
  const store = loadStore();
  const task = store.tasks.find((t) => t.id === req.params.id && t.userId === req.session.userId);

  if (!task) {
    return res.redirect('/tasks');
  }

  return res.render('edit-task', {
    task: { ...task, notes: (task.notes || task.description || '') },
    error: null,
    priorities: PRIORITIES,
    categories: CATEGORIES
  });
});

app.post('/tasks/:id/edit', authRequired, (req, res) => {
  const store = loadStore();
  const task = store.tasks.find((t) => t.id === req.params.id && t.userId === req.session.userId);

  if (!task) {
    return res.redirect('/tasks');
  }

  const input = normalizeTaskInput(req.body);

  if (!input.text) {
    return res.status(400).render('edit-task', {
      task: { ...task, ...input },
      error: 'Task cannot be empty.',
      priorities: PRIORITIES,
      categories: CATEGORIES
    });
  }

  if (!PRIORITIES.includes(input.priority)) {
    return res.status(400).render('edit-task', {
      task: { ...task, ...input },
      error: 'Please choose a valid priority.',
      priorities: PRIORITIES,
      categories: CATEGORIES
    });
  }

  if (!CATEGORIES.includes(input.category)) {
    return res.status(400).render('edit-task', {
      task: { ...task, ...input },
      error: 'Please choose a valid category.',
      priorities: PRIORITIES,
      categories: CATEGORIES
    });
  }

  if (!isValidDueDate(input.dueDate)) {
    return res.status(400).render('edit-task', {
      task: { ...task, ...input },
      error: 'Please choose a valid due date.',
      priorities: PRIORITIES,
      categories: CATEGORIES
    });
  }

  task.text = input.text;
  task.notes = input.notes || null;
  task.priority = input.priority;
  task.category = input.category;
  task.dueDate = input.dueDate || null;

  saveStore(store);
  return res.redirect('/tasks');
});

app.post('/tasks/:id/toggle', authRequired, (req, res) => {
  const store = loadStore();
  const task = store.tasks.find((t) => t.id === req.params.id && t.userId === req.session.userId);

  if (task) {
    task.completed = !task.completed;
    saveStore(store);
  }

  return res.redirect('/tasks');
});

app.post('/tasks/:id/delete', authRequired, (req, res) => {
  const store = loadStore();
  store.tasks = store.tasks.filter((t) => !(t.id === req.params.id && t.userId === req.session.userId));
  saveStore(store);

  return res.redirect('/tasks');
});

app.use((error, req, res, next) => {
  console.error('Unhandled request error:', error);
  if (res.headersSent) {
    return next(error);
  }
  return res.status(500).send('Internal Server Error');
});

ensureDataFile();

app.listen(PORT, () => {
  console.log(`Task Manager server running at http://localhost:${PORT}`);
});
