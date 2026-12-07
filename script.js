const taskInput = document.getElementById('task-input');
const dueDateInput = document.getElementById('due-date-input');
const prioritySelect = document.getElementById('priority-select');
const addBtn = document.getElementById('add-btn');
const taskList = document.getElementById('task-list');
const sortPriorityBtn = document.getElementById('sort-priority-btn');
const enableNotificationsBtn = document.getElementById('enable-notifications-btn');
const notificationArea = document.getElementById('notification-area');
const notificationPanel = document.getElementById('notifications');
const notificationList = document.getElementById('notification-list');
const notificationsEmpty = document.getElementById('notifications-empty');
const closeNotificationsBtn = document.getElementById('close-notifications-btn');
const enableBrowserNotificationsBtn = document.getElementById('enable-browser-notifications-btn');
const themeToggleBtn = document.getElementById('theme-toggle');
const taskProgress = document.getElementById('task-progress');
const taskProgressFill = document.getElementById('task-progress-fill');
const taskProgressLabel = document.getElementById('task-progress-label');
const activeTaskCount = document.getElementById('active-task-count');
const completedTaskCount = document.getElementById('completed-task-count');
const overdueTaskCount = document.getElementById('overdue-task-count');
const taskCompletionRate = document.getElementById('task-completion-rate');
const naturalDatePreview = document.getElementById('natural-date-preview');
const syncStatus = document.getElementById('sync-status');

let currentTasksData = [];
let isSortedByPriority = false;
let countdownInterval = null;
let fetchTasksPromise = null;
const reminderLeadTimeMs = 24 * 60 * 60 * 1000;
const dueReminderGracePeriodMs = 5 * 60 * 1000;
const reminderMilestonesHours = [24, 12, 6, 3];
const sentReminderKeys = new Set();

function updateThemeToggle() {
    const isDarkMode = document.documentElement.classList.contains('dark-mode');
    const label = isDarkMode ? 'Switch to light mode' : 'Switch to dark mode';
    themeToggleBtn.textContent = isDarkMode ? '\u2600' : '\u263e';
    themeToggleBtn.setAttribute('aria-label', label);
    themeToggleBtn.title = label;
}

try {
    if (localStorage.getItem('todo-theme') === 'dark') {
        document.documentElement.classList.add('dark-mode');
    }
} catch {
    // The theme toggle still works for this page when storage is unavailable.
}

if (themeToggleBtn) {
    updateThemeToggle();
    themeToggleBtn.addEventListener('click', () => {
        const isDarkMode = document.documentElement.classList.toggle('dark-mode');
        try {
            localStorage.setItem('todo-theme', isDarkMode ? 'dark' : 'light');
        } catch {
            // Keep the selected theme until the page is closed.
        }
        updateThemeToggle();
    });
}

// 1. Fetch tasks
async function fetchTasks() {
    if (fetchTasksPromise) return fetchTasksPromise;

    currentTasksData = getActiveTasks();
    renderTasks(currentTasksData);
    checkDueDateReminders();

    if (!navigator.onLine) {
        updateSyncStatus();
        return;
    }

    fetchTasksPromise = (async () => {
        updateSyncStatus(null, true);
        const syncResult = await todoTaskStore.syncPending();
        try {
            const allTasks = await todoTaskStore.fetchRemote();
            currentTasksData = allTasks.filter(task => task.task_bucket === 'active' && !task.deleted_at && !task._pendingDeleteForever);
            renderTasks(currentTasksData);
            checkDueDateReminders();
            updateSyncStatus(syncResult.error);
        } catch (error) {
            console.error('Could not refresh tasks from Firebase:', error);
            currentTasksData = getActiveTasks();
            renderTasks(currentTasksData);
            updateSyncStatus(syncResult.error || error);
        }
    })().finally(() => {
        fetchTasksPromise = null;
    });

    return fetchTasksPromise;
}

function updateSyncStatus(error = null, syncing = false) {
    if (!syncStatus) return;
    if (!todoTaskStore.isStorageAvailable()) {
        syncStatus.textContent = 'Local storage unavailable';
    } else if (!navigator.onLine) {
        syncStatus.textContent = 'Offline · changes saved on this device';
    } else if (syncing) {
        syncStatus.textContent = 'Syncing…';
    } else if (error) {
        const detail = error.message || error.code || 'Unknown Firebase error';
        syncStatus.textContent = `Sync failed: ${detail}`;
        syncStatus.title = error.details || error.hint || detail;
        syncStatus.dataset.syncError = 'true';
    } else {
        syncStatus.title = '';
        delete syncStatus.dataset.syncError;
        const pendingCount = todoTaskStore.pendingCount();
        syncStatus.textContent = pendingCount
            ? `${pendingCount} change${pendingCount === 1 ? '' : 's'} waiting to sync`
            : 'Synced';
    }
}

function hasSentReminder(key) {
    if (sentReminderKeys.has(key)) return true;
    try {
        return localStorage.getItem(key) === 'sent';
    } catch {
        return false;
    }
}

function markReminderSent(key) {
    sentReminderKeys.add(key);
    try {
        localStorage.setItem(key, 'sent');
    } catch {
        // Keep the in-memory guard when browser storage is unavailable.
    }
}

function showInAppReminder(task, messageText, reminderKey) {
    const toast = document.createElement('div');
    toast.className = 'reminder-toast';

    const message = document.createElement('span');
    message.textContent = messageText;

    const dismissButton = document.createElement('button');
    dismissButton.type = 'button';
    dismissButton.textContent = 'Dismiss';
    dismissButton.setAttribute('aria-label', `Dismiss reminder for ${task.task}`);
    dismissButton.addEventListener('click', () => toast.remove());

    toast.append(message, dismissButton);
    toast.dataset.reminderKey = reminderKey;
    notificationArea.appendChild(toast);
    window.setTimeout(() => toast.remove(), 15000);
}

function sendTaskReminder(task, key, title, message) {
    if (hasSentReminder(key)) return;

    markReminderSent(key);
    showInAppReminder(task, message, key);

    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            const notification = new Notification(title, {
                body: task.task,
                tag: key
            });
            notification.addEventListener('click', () => {
                window.focus();
                notification.close();
            });
        } catch (error) {
            console.warn('Could not show system notification:', error);
        }
    }
}

function checkDueDateReminders() {
    const now = Date.now();

    currentTasksData.forEach(task => {
        if (task.is_completed || !task.due_date) return;

        const dueTime = new Date(task.due_date).getTime();
        const timeUntilDue = dueTime - now;
        if (timeUntilDue <= 0) {
            if (timeUntilDue >= -dueReminderGracePeriodMs) {
                const dueKey = `todo-due-${task.id}-${dueTime}`;
                sendTaskReminder(task, dueKey, 'Task is due now', `Due now: ${task.task}`);
            }
            return;
        }
        for (const hours of reminderMilestonesHours) {
            const thresholdMs = hours * 60 * 60 * 1000;
            if (timeUntilDue > thresholdMs || timeUntilDue <= thresholdMs - dueReminderGracePeriodMs) continue;

            const reminderKey = `todo-reminder-${task.id}-${dueTime}-${hours}h`;
            const timeLabel = `${hours} hours`;
            sendTaskReminder(task, reminderKey, `Task due in ${timeLabel}`, `Due in ${timeLabel}: ${task.task}`);
            break;
        }
    });
}

function getReminderTasks() {
    const now = Date.now();
    const reminderCutoff = now + reminderLeadTimeMs;

    return getActiveTasks()
        .filter(task => {
            if (task.is_completed || !task.due_date) return false;
            const dueTime = new Date(task.due_date).getTime();
            return Number.isFinite(dueTime) && dueTime <= reminderCutoff;
        })
        .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime());
}

function renderNotifications() {
    if (!notificationList || !notificationsEmpty) return;

    const tasks = getReminderTasks();
    notificationList.replaceChildren();
    notificationsEmpty.hidden = tasks.length > 0;

    tasks.forEach(task => {
        const dueTime = new Date(task.due_date).getTime();
        const isOverdue = dueTime < Date.now();
        const item = document.createElement('li');
        item.className = isOverdue
            ? 'notification-item notification-item--overdue'
            : 'notification-item';

        const title = document.createElement('strong');
        title.textContent = task.task;

        const details = document.createElement('span');
        details.className = 'notification-item-details';
        details.textContent = `${isOverdue ? 'Overdue' : 'Due within 24 hours'} · ${formatDate(task.due_date)}`;

        item.append(title, details);
        notificationList.appendChild(item);
    });
}

function showNotifications() {
    if (!notificationPanel) return;
    notificationPanel.hidden = false;
    renderNotifications();
    notificationPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

if (enableNotificationsBtn) {
    enableNotificationsBtn.addEventListener('click', showNotifications);
}
if (closeNotificationsBtn) {
    closeNotificationsBtn.addEventListener('click', () => {
        notificationPanel.hidden = true;
        enableNotificationsBtn?.focus();
    });
}
function updateBrowserNotificationsButton() {
    if (!enableBrowserNotificationsBtn) return;
    if (!('Notification' in window)) {
        enableBrowserNotificationsBtn.hidden = true;
        return;
    }

    enableBrowserNotificationsBtn.hidden = Notification.permission === 'granted';
    enableBrowserNotificationsBtn.disabled = Notification.permission === 'denied';
    enableBrowserNotificationsBtn.textContent = Notification.permission === 'denied'
        ? 'Alerts blocked in browser settings'
        : 'Enable browser alerts';
}

if (enableBrowserNotificationsBtn) {
    enableBrowserNotificationsBtn.addEventListener('click', async () => {
        if (!('Notification' in window)) return;
        try {
            await Notification.requestPermission();
            updateBrowserNotificationsButton();
            if (Notification.permission === 'granted') checkDueDateReminders();
        } catch (error) {
            console.error('Could not request notification permission:', error);
        }
    });
    updateBrowserNotificationsButton();
}
if (window.location.hash === '#notifications') showNotifications();

setInterval(() => {
    checkDueDateReminders();
    if (notificationPanel && !notificationPanel.hidden) renderNotifications();
}, 60 * 1000);

function parseNaturalTaskDate(text) {
    if (!window.chrono || !text.trim()) return null;

    const match = window.chrono.parse(text, new Date(), { forwardDate: true })[0];
    if (!match) return null;

    const date = match.start.date();
    if (Number.isNaN(date.getTime())) return null;

    const task = `${text.slice(0, match.index)} ${text.slice(match.index + match.text.length)}`
        .replace(/\s+/g, ' ')
        .replace(/^[,.;\s]+|[,.;\s]+$/g, '')
        .trim();

    return { date, task };
}

let lastNaturalDateValue = '';

function updateNaturalDatePreview() {
    const parsed = parseNaturalTaskDate(taskInput.value);
    if (!parsed) {
        naturalDatePreview.hidden = true;
        if (lastNaturalDateValue && dueDateInput.value === lastNaturalDateValue) {
            dueDateInput.value = '';
        }
        lastNaturalDateValue = '';
        return;
    }

    const parsedDateISO = parsed.date.toISOString();
    const parsedInputValue = toDateTimeLocalValue(parsedDateISO);
    if (!dueDateInput.value || dueDateInput.value === lastNaturalDateValue) {
        dueDateInput.value = parsedInputValue;
        lastNaturalDateValue = parsedInputValue;
    }

    naturalDatePreview.textContent = `Due date detected: ${formatDate(parsedDateISO)}. This date will be used for reminders.`;
    naturalDatePreview.hidden = false;
}

function getActiveTasks() {
    return todoTaskStore.getTasks().filter(task =>
        task.task_bucket === 'active' && !task.deleted_at && !task._pendingDeleteForever
    );
}

taskInput.addEventListener('input', updateNaturalDatePreview);

// 2. Add task
async function addTask() {
    const rawTaskText = taskInput.value.trim();
    const parsedNaturalDate = parseNaturalTaskDate(rawTaskText);
    const taskText = parsedNaturalDate ? parsedNaturalDate.task : rawTaskText;
    const priorityValue = prioritySelect.value;
    const dueDateValue = dueDateInput.value
        ? new Date(dueDateInput.value).toISOString()
        : parsedNaturalDate?.date.toISOString() || null;
    const startedAtValue = new Date().toISOString();

    if (!taskText) return;

    const newTask = todoTaskStore.addTask({
            task: taskText,
            is_completed: false, 
            priority: priorityValue,
            started_at: startedAtValue,
            due_date: dueDateValue,
            finished_at: null,
            deleted_at: null,
            task_bucket: 'active'
        });
    if (!newTask) return;
    currentTasksData = [newTask, ...currentTasksData];
    renderTasks(currentTasksData);
    taskInput.value = '';
    dueDateInput.value = '';
    naturalDatePreview.hidden = true;
    lastNaturalDateValue = '';
    updateSyncStatus();
    if (navigator.onLine) fetchTasks();
}

// 3. Toggle completion
async function toggleTask(event, id, currentStatus) {
    event?.stopPropagation?.();
    
    const existingTask = currentTasksData.find(task => task.id === id);
    const previousStatus = existingTask ? existingTask.is_completed : currentStatus;
    const previousFinishedAt = existingTask?.finished_at ?? null;
    const newStatus = !previousStatus;
    const finishedAtValue = newStatus ? new Date().toISOString() : null;

    currentTasksData = currentTasksData.map(task => task.id === id
        ? { ...task, is_completed: newStatus, finished_at: finishedAtValue }
        : task);
    const updatedTask = currentTasksData.find(task => String(task.id) === String(id));
    if (updatedTask) todoTaskStore.updateTask(updatedTask);
    renderTasks(currentTasksData);
    updateSyncStatus();
    if (navigator.onLine) fetchTasks();
}

// 4. Move task to recently deleted
async function deleteTask(event, id) {
    event?.stopPropagation?.();
    const task = currentTasksData.find(candidate => String(candidate.id) === String(id));
    if (!task) return;
    todoTaskStore.updateTask({ ...task, deleted_at: new Date().toISOString() });
    currentTasksData = currentTasksData.filter(task => task.id !== id);
    renderTasks(currentTasksData);
    updateSyncStatus();
    if (navigator.onLine) fetchTasks();
}

// Helper: Format ISO date nicely
function formatDate(isoString) {
    if (!isoString) return 'None';
    const date = new Date(isoString);
    return date.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function toDateTimeLocalValue(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
}

// Helper: Calculate short badge countdown
function getCountdownText(dueDateISO) {
    if (!dueDateISO) return '';
    const diff = new Date(dueDateISO) - new Date();
    if (diff < 0) return `<span class="countdown-badge countdown-overdue">Overdue</span>`;
    
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const days = Math.floor(hours / 24);
    
    if (days > 0) return `<span class="countdown-badge">Due in ${days}d</span>`;
    if (hours > 0) return `<span class="countdown-badge">Due in ${hours}h</span>`;
    return `<span class="countdown-badge countdown-overdue short-countdown" data-due="${dueDateISO}">${getShortCountdownText(dueDateISO)}</span>`;
}

function getShortCountdownText(dueDateISO) {
    const diff = new Date(dueDateISO) - new Date();
    if (diff <= 0) return 'Overdue';

    const minutes = Math.floor(diff / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    return `Due in ${minutes}m ${seconds}s`;
}

// Helper: Detailed live remaining time string for the drawer
function getLiveRemainingTime(dueDateISO) {
    if (!dueDateISO) return 'No due date set';
    const diff = new Date(dueDateISO) - new Date();
    if (diff < 0) return '<span style="color: #e74c3c; font-weight: bold;">Overdue</span>';

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    const days = Math.floor(hours / 24);
    const remHours = hours % 24;

    if (days > 0) {
        return `${days}d ${remHours}h ${minutes}m ${seconds}s remaining`;
    }
    return `${hours}h ${minutes}m ${seconds}s remaining`;
}

// 5. Render tasks
// 5. Render tasks
function renderTasks(tasks) {
    taskList.innerHTML = '';
    if (!tasks) return;
    if (notificationPanel && !notificationPanel.hidden) renderNotifications();

    const completedCount = tasks.filter(task => task.is_completed).length;
    const completionPercent = tasks.length === 0 ? 0 : Math.round((completedCount / tasks.length) * 100);
    const activeCount = tasks.length - completedCount;
    const overdueCount = tasks.filter(task => (
        !task.is_completed
        && task.due_date
        && new Date(task.due_date).getTime() < Date.now()
    )).length;
    activeTaskCount.textContent = String(activeCount);
    completedTaskCount.textContent = String(completedCount);
    overdueTaskCount.textContent = String(overdueCount);
    taskCompletionRate.textContent = `${completionPercent}%`;
    taskProgressLabel.textContent = `${completedCount} of ${tasks.length} tasks completed (${completionPercent}%)`;
    taskProgress.setAttribute('aria-valuenow', completionPercent);
    taskProgressFill.style.width = `${completionPercent}%`;

    let tasksToRender = tasks.filter(task => !task.is_completed);

    // Sorting
    tasksToRender.sort((a, b) => {
        if (a.is_completed !== b.is_completed) return a.is_completed ? 1 : -1;
        if (isSortedByPriority) {
            const weights = { high: 1, medium: 2, low: 3 };
            const pA = weights[a.priority || 'medium'] ?? 2;
            const pB = weights[b.priority || 'medium'] ?? 2;
            if (pA !== pB) return pA - pB;

            const dueA = a.due_date ? new Date(a.due_date).getTime() : Infinity;
            const dueB = b.due_date ? new Date(b.due_date).getTime() : Infinity;
            const dueTimeA = Number.isFinite(dueA) ? dueA : Infinity;
            const dueTimeB = Number.isFinite(dueB) ? dueB : Infinity;
            if (dueTimeA !== dueTimeB) return dueTimeA - dueTimeB;
        }
        return new Date(b.created_at) - new Date(a.created_at);
    });

    tasksToRender.forEach(item => {
        const li = document.createElement('li');
        li.dataset.taskId = item.id;
        
        // Ensure completed class is applied if database says it's done
        if (item.is_completed) {
            li.classList.add('completed');
        }

        const priority = item.priority || 'medium';
        const countdownHTML = !item.is_completed ? getCountdownText(item.due_date) : '';

        li.innerHTML = `
            <div class="task-main-row">
                <div class="task-click-target">
                    <span class="task-text-span">${item.task}</span>
                    ${countdownHTML}
                </div>

                <div class="task-actions">
                    <span class="priority-badge priority-${priority}">${priority}</span>
                    <button class="slide-toggle-btn" style="background-color: #f1f2f6; border: none; border-radius: 6px; cursor: pointer; font-size: 11px; font-weight: 600; padding: 4px 8px; color: #555;">See Details</button>
                    <button class="delete-btn" style="background: none; border: none; cursor: pointer; color: #e74c3c; font-weight: bold; font-size: 14px;">❌</button>
                </div>
            </div>
            <div class="task-details">
                <div class="task-full-title"><strong>Task:</strong> <span class="task-full-title-text"></span></div>
                <div><strong>Started:</strong> ${formatDate(item.started_at)}</div>
                <div><strong>Due Date:</strong> ${formatDate(item.due_date)}</div>
                ${!item.is_completed && item.due_date ? `<div class="live-countdown" data-due="${item.due_date}" style="color: #2980b9; font-weight: 500; margin-top: 2px;"><strong>Remaining:</strong> ${getLiveRemainingTime(item.due_date)}</div>` : ''}
                ${item.is_completed ? `<div><strong>Finished:</strong> ${formatDate(item.finished_at)}</div>` : ''}
                <div class="task-details-editor">
                    <label class="edit-title-label">Task title<input class="edit-task-title" type="text" required></label>
                    <label>Due date and time<input class="edit-due-date" type="datetime-local" value="${toDateTimeLocalValue(item.due_date)}"></label>
                    <label>Priority<select class="edit-priority">
                        <option value="low" ${priority === 'low' ? 'selected' : ''}>Low</option>
                        <option value="medium" ${priority === 'medium' ? 'selected' : ''}>Medium</option>
                        <option value="high" ${priority === 'high' ? 'selected' : ''}>High</option>
                    </select></label>
                    <button class="save-details-btn" type="button">Save details</button>
                </div>
            </div>
        `;
        li.querySelector('.task-full-title-text').textContent = item.task;
        li.querySelector('.edit-task-title').value = item.task;

        li.addEventListener('click', e => {
            if (e.target.closest('button, input, select, textarea, summary, a')) return;
            toggleTask(e, item.id, item.is_completed);
        });

        // Delete button
        const deleteBtn = li.querySelector('.delete-btn');
        deleteBtn.addEventListener('click', (e) => {
            deleteTask(e, item.id);
        });

        // Slide Drawer Toggle Event with text change
        const slideBtn = li.querySelector('.slide-toggle-btn');
        slideBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            li.classList.toggle('expanded');
            slideBtn.textContent = li.classList.contains('expanded') ? 'Hide Details' : 'See Details';
        });

        const saveDetailsBtn = li.querySelector('.save-details-btn');
        saveDetailsBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            saveDetailsBtn.disabled = true;

            const updatedTaskTitle = li.querySelector('.edit-task-title').value.trim();
            if (!updatedTaskTitle) {
                saveDetailsBtn.disabled = false;
                window.alert('Task title cannot be empty.');
                return;
            }
            const dueDateInput = li.querySelector('.edit-due-date');
            const dueDate = dueDateInput.value ? new Date(dueDateInput.value).toISOString() : null;
            const updatedPriority = li.querySelector('.edit-priority').value;

            currentTasksData = currentTasksData.map(task => task.id === item.id
                ? { ...task, task: updatedTaskTitle, due_date: dueDate, priority: updatedPriority }
                : task);
            const updatedTask = currentTasksData.find(task => String(task.id) === String(item.id));
            if (updatedTask) todoTaskStore.updateTask(updatedTask);
            renderTasks(currentTasksData);
            const updatedRow = Array.from(taskList.children).find(row => row.dataset.taskId === String(item.id));
            if (updatedRow) {
                updatedRow.classList.add('expanded');
                updatedRow.querySelector('.slide-toggle-btn').textContent = 'Hide Details';
            }
            updateSyncStatus();
            if (navigator.onLine) fetchTasks();
        });

        taskList.appendChild(li);
    });
}

// Setup live updating interval for timers every second
if (countdownInterval) clearInterval(countdownInterval);
countdownInterval = setInterval(() => {
    document.querySelectorAll('.short-countdown').forEach(el => {
        el.textContent = getShortCountdownText(el.getAttribute('data-due'));
    });

    document.querySelectorAll('.live-countdown').forEach(el => {
        const dueDate = el.getAttribute('data-due');
        el.innerHTML = `<strong>Remaining:</strong> ${getLiveRemainingTime(dueDate)}`;
    });
}, 1000);

// Sort button toggle listener
if (sortPriorityBtn) {
    sortPriorityBtn.addEventListener('click', () => {
        isSortedByPriority = !isSortedByPriority;
        sortPriorityBtn.textContent = isSortedByPriority ? "Sort: Default " : "Sort: High to Low ";
        renderTasks(currentTasksData);
    });
}

if (addBtn) addBtn.addEventListener('click', addTask);
if (taskInput) {
    taskInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') addTask();
    });
}

window.addEventListener('online', fetchTasks);
window.addEventListener('offline', () => updateSyncStatus());
window.addEventListener('storage', event => {
    const user = window.firebaseCurrentUser;
    if (!user || event.key !== `todo-task-cache-firebase-v1-${user.uid}`) return;

    currentTasksData = getActiveTasks();
    renderTasks(currentTasksData);
    checkDueDateReminders();
    updateSyncStatus();
});
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) fetchTasks();
});
setInterval(() => {
    if (navigator.onLine) fetchTasks();
}, 30000);

let unsubscribeRemoteTasks = null;
function handleFirebaseAuthState(user) {
    if (unsubscribeRemoteTasks) unsubscribeRemoteTasks();
    unsubscribeRemoteTasks = null;
    if (!user) {
        currentTasksData = [];
        renderTasks(currentTasksData);
        updateSyncStatus();
        return;
    }
    fetchTasks();
    unsubscribeRemoteTasks = todoTaskStore.subscribeRemote(fetchTasks);
}

window.addEventListener('firebase-auth-state', event => handleFirebaseAuthState(event.detail.user));
if (window.firebaseCurrentUser) handleFirebaseAuthState(window.firebaseCurrentUser);