(() => {
    const taskFields = ['task', 'is_completed', 'priority', 'started_at', 'due_date', 'finished_at', 'deleted_at', 'task_bucket'];
    let currentUser = null;
    let storageKey = null;
    let syncPromise = null;
    let storageAvailable = true;

    function readTasks() {
        if (!storageKey) return [];
        try {
            const stored = localStorage.getItem(storageKey);
            const tasks = stored ? JSON.parse(stored) : [];
            return Array.isArray(tasks)
                ? tasks.map(task => ({ ...task, task_bucket: task.task_bucket || 'active' }))
                : [];
        } catch (error) {
            storageAvailable = false;
            console.error('Could not read the local task cache:', error);
            return [];
        }
    }

    function writeTasks(tasks) {
        if (!storageKey) return false;
        try {
            localStorage.setItem(storageKey, JSON.stringify(tasks));
            storageAvailable = true;
            window.dispatchEvent(new Event('todo-cache-change'));
            return true;
        } catch (error) {
            storageAvailable = false;
            console.error('Could not save tasks on this device:', error);
            return false;
        }
    }

    function localId() {
        return `local-${window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    }

    function taskPayload(task) {
        return Object.fromEntries(taskFields.map(field => [
            field,
            field === 'task_bucket' ? task[field] || 'active' : task[field] ?? null
        ]));
    }

    function samePayload(first, second) {
        return taskFields.every(field => field === 'task_bucket'
            ? (first[field] || 'active') === (second[field] || 'active')
            : (first[field] ?? null) === (second[field] ?? null));
    }

    function replaceTask(id, replacement) {
        const tasks = readTasks();
        const index = tasks.findIndex(task => String(task.id) === String(id));
        if (index < 0) return false;
        tasks[index] = replacement;
        writeTasks(tasks);
        return true;
    }

    function removeTask(id) {
        writeTasks(readTasks().filter(task => String(task.id) !== String(id)));
    }

    function mergeRemote(remoteTasks) {
        const cachedTasks = readTasks();
        const pendingTasks = cachedTasks.filter(task => task._syncState && task._syncState !== 'synced');
        const pendingById = new Map(pendingTasks
            .filter(task => !task._localOnly)
            .map(task => [String(task.id), task]));
        const remoteIds = new Set(remoteTasks.map(task => String(task.id)));
        const mergedTasks = remoteTasks.map(task => pendingById.get(String(task.id)) || {
            ...task,
            _localOnly: false,
            _syncState: 'synced'
        });

        pendingTasks.forEach(task => {
            if (task._localOnly || !remoteIds.has(String(task.id))) {
                if (!mergedTasks.some(existing => String(existing.id) === String(task.id))) {
                    mergedTasks.push(task);
                }
            }
        });

        writeTasks(mergedTasks);
        return mergedTasks;
    }

    function addTask(task) {
        if (!currentUser) return null;
        const createdTask = {
            ...task,
            task_bucket: task.task_bucket || 'active',
            id: localId(),
            created_at: task.created_at || task.started_at,
            _localOnly: true,
            _syncState: 'pending_create'
        };
        writeTasks([createdTask, ...readTasks()]);
        return createdTask;
    }

    function updateTask(task) {
        if (!currentUser) return null;
        const updatedTask = {
            ...task,
            _syncState: task._localOnly ? 'pending_create' : 'pending_update'
        };
        replaceTask(task.id, updatedTask);
        return updatedTask;
    }

    function permanentlyDeleteTask(task) {
        if (!currentUser) return;
        if (task._localOnly) {
            removeTask(task.id);
            return;
        }
        updateTask({ ...task, _pendingDeleteForever: true });
    }

    function mergeTaskData(latestTask, remoteTask, sentPayload) {
        const latestPayload = taskPayload(latestTask);
        return {
            ...remoteTask,
            ...latestPayload,
            id: latestTask.id,
            _localOnly: false,
            _pendingDeleteForever: Boolean(latestTask._pendingDeleteForever),
            _syncState: samePayload(latestPayload, sentPayload) && !latestTask._pendingDeleteForever
                ? 'synced'
                : 'pending_update'
        };
    }

    function taskCollection() {
        if (!currentUser) throw new Error('Sign in before accessing tasks.');
        return window.firebaseDb.collection('users').doc(currentUser.uid).collection('tasks');
    }

    async function syncPending() {
        if (!currentUser || !navigator.onLine) return { synced: 0, error: null };
        if (syncPromise) return syncPromise;

        const userId = currentUser.uid;
        const tasksCollection = taskCollection();
        let synced = 0;
        syncPromise = (async () => {
            const pendingTasks = readTasks().filter(task => task._syncState && task._syncState !== 'synced');

            for (const task of pendingTasks) {
                if (!navigator.onLine || !currentUser || currentUser.uid !== userId) break;
                const latestTask = readTasks().find(candidate => String(candidate.id) === String(task.id));
                if (!latestTask || latestTask._syncState === 'synced') continue;

                const taskDocument = tasksCollection.doc(String(latestTask.id));
                if (latestTask._pendingDeleteForever) {
                    if (latestTask._localOnly) {
                        removeTask(latestTask.id);
                        synced += 1;
                        continue;
                    }
                    await taskDocument.delete();
                    if (!currentUser || currentUser.uid !== userId) {
                        synced += 1;
                        continue;
                    }
                    removeTask(latestTask.id);
                    synced += 1;
                    continue;
                }

                const sentPayload = taskPayload(latestTask);
                if (latestTask._localOnly) {
                    await taskDocument.set(sentPayload);
                    if (!currentUser || currentUser.uid !== userId) {
                        synced += 1;
                        continue;
                    }
                    const currentTask = readTasks().find(candidate => String(candidate.id) === String(task.id));
                    if (currentTask) replaceTask(task.id, mergeTaskData(currentTask, sentPayload, sentPayload));
                    synced += 1;
                    continue;
                }

                await taskDocument.set(sentPayload, { merge: true });
                if (!currentUser || currentUser.uid !== userId) {
                    synced += 1;
                    continue;
                }
                const currentTask = readTasks().find(candidate => String(candidate.id) === String(task.id));
                if (currentTask) {
                    replaceTask(task.id, {
                        ...currentTask,
                        _syncState: samePayload(taskPayload(currentTask), sentPayload)
                            && !currentTask._pendingDeleteForever
                            ? 'synced'
                            : 'pending_update'
                    });
                }
                synced += 1;
            }

            return { synced, error: null };
        })().catch(error => ({ synced, error })).finally(() => {
            syncPromise = null;
        });

        return syncPromise;
    }

    async function fetchRemote() {
        if (!currentUser) return [];
        const snapshot = await taskCollection().get();
        const remoteTasks = snapshot.docs.map(document => ({
            ...document.data(),
            id: document.id,
            _localOnly: false,
            _syncState: 'synced'
        }));
        remoteTasks.sort((first, second) =>
            new Date(second.created_at || second.started_at) - new Date(first.created_at || first.started_at));
        return mergeRemote(remoteTasks);
    }

    function subscribeRemote(onChange) {
        if (!currentUser) return () => {};
        return taskCollection().onSnapshot(snapshot => {
            const remoteTasks = snapshot.docs.map(document => ({
                ...document.data(),
                id: document.id,
                _localOnly: false,
                _syncState: 'synced'
            }));
            mergeRemote(remoteTasks);
            onChange();
        }, error => {
            console.error('Could not listen for Firebase task changes:', error);
        });
    }

    function setUser(user) {
        const nextUserId = user ? user.uid : null;
        if (currentUser?.uid === nextUserId) return;
        currentUser = user;
        storageKey = nextUserId ? `todo-task-cache-firebase-v1-${nextUserId}` : null;
        storageAvailable = true;
        window.dispatchEvent(new Event('todo-cache-change'));
    }

    window.todoTaskStore = {
        addTask,
        fetchRemote,
        getTasks: readTasks,
        isStorageAvailable: () => storageAvailable,
        mergeRemote,
        pendingCount: () => readTasks().filter(task => task._syncState && task._syncState !== 'synced').length,
        permanentlyDeleteTask,
        setUser,
        subscribeRemote,
        syncPending,
        updateTask
    };

    if (window.firebaseCurrentUser) setUser(window.firebaseCurrentUser);
})();
