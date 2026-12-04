(() => {
  "use strict";

  const STORAGE_KEY = "taskflow_app_state_v1";
  const THEME_KEY = "taskflow_theme_v1";
  const VALID_FILTERS = new Set(["all", "active", "completed"]);
  const VALID_PRIORITIES = new Set(["high", "medium", "low"]);
  const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 };

  /** @type {{ tasks: Array<Object>, filter: string, searchQuery: string, sortBy: string, editingId: string | null }} */
  const state = {
    tasks: [],
    filter: "all",
    searchQuery: "",
    sortBy: "newest",
    editingId: null,
  };

  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== "object") return null;
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) return null;

    return {
      id: typeof raw.id === "string" && raw.id ? raw.id : generateId(),
      title,
      completed: Boolean(raw.completed),
      priority: VALID_PRIORITIES.has(raw.priority) ? raw.priority : "medium",
      dueDate: typeof raw.dueDate === "string" ? raw.dueDate : "",
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    };
  }

  function loadStateFromStorage(storage = window.localStorage) {
    try {
      const serialized = storage.getItem(STORAGE_KEY);
      if (!serialized) return;
      const parsed = JSON.parse(serialized);
      if (parsed && Array.isArray(parsed.tasks)) {
        state.tasks = parsed.tasks.map(normalizeTask).filter(Boolean);
      }
      if (parsed && VALID_FILTERS.has(parsed.filter)) {
        state.filter = parsed.filter;
      }
      if (parsed && typeof parsed.sortBy === "string") {
        state.sortBy = parsed.sortBy;
      }
    } catch (err) {
      console.warn("Unable to read persisted tasks from localStorage:", err);
    }
  }

  function saveStateToStorage(storage = window.localStorage) {
    try {
      const payload = {
        tasks: state.tasks,
        filter: state.filter,
        sortBy: state.sortBy,
      };
      storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn("Unable to persist tasks to localStorage:", err);
    }
  }

  // --- Pure State Operations (CRUD & Queries) ---

  function createTask({ title, priority = "medium", dueDate = "" }) {
    const trimmed = String(title || "").trim();
    if (!trimmed) {
      return { ok: false, error: "Please enter a task description." };
    }
    const now = Date.now();
    const task = {
      id: generateId(),
      title: trimmed,
      completed: false,
      priority: VALID_PRIORITIES.has(priority) ? priority : "medium",
      dueDate: typeof dueDate === "string" ? dueDate : "",
      createdAt: now,
      updatedAt: now,
    };
    state.tasks = [task, ...state.tasks];
    return { ok: true, task };
  }

  function toggleTaskCompletion(id) {
    let found = false;
    state.tasks = state.tasks.map((task) => {
      if (task.id !== id) return task;
      found = true;
      return { ...task, completed: !task.completed, updatedAt: Date.now() };
    });
    return found;
  }

  function updateTask(id, updates) {
    const nextTitle = typeof updates.title === "string" ? updates.title.trim() : undefined;
    if (nextTitle !== undefined && !nextTitle) {
      return { ok: false, error: "Task title cannot be empty." };
    }

    let updatedTask = null;
    state.tasks = state.tasks.map((task) => {
      if (task.id !== id) return task;
      updatedTask = {
        ...task,
        title: nextTitle !== undefined ? nextTitle : task.title,
        priority: VALID_PRIORITIES.has(updates.priority) ? updates.priority : task.priority,
        dueDate: typeof updates.dueDate === "string" ? updates.dueDate : task.dueDate,
        updatedAt: Date.now(),
      };
      return updatedTask;
    });

    if (!updatedTask) {
      return { ok: false, error: "Task not found." };
    }
    return { ok: true, task: updatedTask };
  }

  function deleteTask(id) {
    const prevLength = state.tasks.length;
    state.tasks = state.tasks.filter((task) => task.id !== id);
    if (state.editingId === id) {
      state.editingId = null;
    }
    return state.tasks.length < prevLength;
  }

  function clearCompletedTasks() {
    const prevLength = state.tasks.length;
    state.tasks = state.tasks.filter((task) => !task.completed);
    if (state.editingId && !state.tasks.some((t) => t.id === state.editingId)) {
      state.editingId = null;
    }
    return prevLength - state.tasks.length;
  }

  function toggleAllTasks() {
    if (state.tasks.length === 0) return false;
    const allCompleted = state.tasks.every((task) => task.completed);
    const nextStatus = !allCompleted;
    const now = Date.now();
    state.tasks = state.tasks.map((task) => ({
      ...task,
      completed: nextStatus,
      updatedAt: now,
    }));
    return true;
  }

  function setFilter(filter) {
    if (!VALID_FILTERS.has(filter)) return false;
    state.filter = filter;
    state.editingId = null;
    return true;
  }

  function getTaskCounts() {
    const total = state.tasks.length;
    const completed = state.tasks.reduce((count, t) => count + (t.completed ? 1 : 0), 0);
    const active = total - completed;
    return { all: total, active, completed };
  }

  function getVisibleTasks() {
    const query = state.searchQuery.trim().toLowerCase();

    const filtered = state.tasks.filter((task) => {
      if (state.filter === "active" && task.completed) return false;
      if (state.filter === "completed" && !task.completed) return false;
      if (query && !task.title.toLowerCase().includes(query)) return false;
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      switch (state.sortBy) {
        case "oldest":
          return a.createdAt - b.createdAt;
        case "priority": {
          const diff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
          return diff !== 0 ? diff : b.createdAt - a.createdAt;
        }
        case "due": {
          if (!a.dueDate && !b.dueDate) return b.createdAt - a.createdAt;
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        }
        case "newest":
        default:
          return b.createdAt - a.createdAt;
      }
    });

    return sorted;
  }

  // --- Formatting Helpers ---

  function getTodayIsoDate() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatDueDate(isoDate) {
    if (!isoDate) return "";
    const parts = isoDate.split("-");
    if (parts.length !== 3) return isoDate;
    const [year, month, day] = parts.map(Number);
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) return isoDate;
    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: year !== new Date().getFullYear() ? "numeric" : undefined,
    });
  }

  // --- DOM Controller ---

  function initApp() {
    const dom = {
      form: document.getElementById("task-form"),
      taskInput: document.getElementById("task-input"),
      taskPriority: document.getElementById("task-priority"),
      taskDue: document.getElementById("task-due"),
      formError: document.getElementById("form-error"),
      taskList: document.getElementById("task-list"),
      filterTabs: document.getElementById("filter-tabs"),
      searchInput: document.getElementById("search-input"),
      sortSelect: document.getElementById("sort-select"),
      activeCount: document.getElementById("active-count"),
      completionRate: document.getElementById("completion-rate"),
      progressTrack: document.getElementById("progress-bar-track"),
      progressFill: document.getElementById("progress-fill"),
      emptyState: document.getElementById("empty-state"),
      emptyTitle: document.getElementById("empty-title"),
      emptyDescription: document.getElementById("empty-description"),
      listFooter: document.getElementById("list-footer"),
      toggleAllBtn: document.getElementById("toggle-all-btn"),
      clearCompletedBtn: document.getElementById("clear-completed-btn"),
      completedClearCount: document.getElementById("completed-clear-count"),
      themeToggle: document.getElementById("theme-toggle"),
    };

    function applyTheme(theme) {
      if (theme === "dark") {
        document.documentElement.setAttribute("data-theme", "dark");
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
    }

    function loadTheme() {
      try {
        const savedTheme = window.localStorage.getItem(THEME_KEY);
        if (savedTheme === "dark" || savedTheme === "light") {
          applyTheme(savedTheme);
          return;
        }
      } catch (_) {
        // Ignore storage access errors
      }
      const prefersDark =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(prefersDark ? "dark" : "light");
    }

    function setFormError(message) {
      dom.formError.textContent = message || "";
    }

    function createDisplayTaskElement(task, todayIso) {
      const li = document.createElement("li");
      li.className = `task-item${task.completed ? " is-completed" : ""}`;
      li.dataset.id = task.id;

      const main = document.createElement("div");
      main.className = "task-main";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "task-checkbox";
      checkbox.checked = task.completed;
      checkbox.dataset.action = "toggle";
      checkbox.setAttribute("aria-label", `Mark "${task.title}" as ${task.completed ? "active" : "completed"}`);

      const content = document.createElement("div");
      content.className = "task-content";

      const titleEl = document.createElement("p");
      titleEl.className = "task-title";
      titleEl.textContent = task.title;
      titleEl.dataset.action = "start-edit";
      titleEl.title = "Double-click to edit";

      const meta = document.createElement("div");
      meta.className = "task-meta";

      const priorityBadge = document.createElement("span");
      priorityBadge.className = `badge badge-${task.priority}`;
      priorityBadge.textContent = `${task.priority} priority`;
      meta.appendChild(priorityBadge);

      if (task.dueDate) {
        const duePill = document.createElement("span");
        const isOverdue = !task.completed && task.dueDate < todayIso;
        duePill.className = `due-pill${isOverdue ? " is-overdue" : ""}`;
        duePill.textContent = `${isOverdue ? "Overdue: " : "Due "}${formatDueDate(task.dueDate)}`;
        meta.appendChild(duePill);
      }

      content.append(titleEl, meta);
      main.append(checkbox, content);

      const actions = document.createElement("div");
      actions.className = "task-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "action-btn";
      editBtn.dataset.action = "edit";
      editBtn.textContent = "Edit";
      editBtn.setAttribute("aria-label", `Edit "${task.title}"`);

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "action-btn delete-btn";
      deleteBtn.dataset.action = "delete";
      deleteBtn.textContent = "Delete";
      deleteBtn.setAttribute("aria-label", `Delete "${task.title}"`);

      actions.append(editBtn, deleteBtn);
      li.append(main, actions);
      return li;
    }

    function createEditTaskElement(task) {
      const li = document.createElement("li");
      li.className = "task-item is-editing";
      li.dataset.id = task.id;

      const editForm = document.createElement("div");
      editForm.className = "edit-form";

      const editInput = document.createElement("input");
      editInput.type = "text";
      editInput.className = "edit-input";
      editInput.value = task.title;
      editInput.maxLength = 200;
      editInput.setAttribute("aria-label", "Edit task title");

      const editMeta = document.createElement("div");
      editMeta.className = "edit-meta";

      const editPriority = document.createElement("select");
      editPriority.className = "edit-priority";
      editPriority.setAttribute("aria-label", "Edit task priority");
      ["high", "medium", "low"].forEach((level) => {
        const option = document.createElement("option");
        option.value = level;
        option.textContent = `${level.charAt(0).toUpperCase() + level.slice(1)} priority`;
        if (task.priority === level) option.selected = true;
        editPriority.appendChild(option);
      });

      const editDue = document.createElement("input");
      editDue.type = "date";
      editDue.className = "edit-due";
      editDue.value = task.dueDate || "";
      editDue.setAttribute("aria-label", "Edit due date");

      const actions = document.createElement("div");
      actions.className = "task-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "action-btn save-btn";
      saveBtn.dataset.action = "save-edit";
      saveBtn.textContent = "Save";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "action-btn";
      cancelBtn.dataset.action = "cancel-edit";
      cancelBtn.textContent = "Cancel";

      actions.append(saveBtn, cancelBtn);
      editMeta.append(editPriority, editDue, actions);
      editForm.append(editInput, editMeta);
      li.appendChild(editForm);
      return li;
    }

    function renderEmptyState(counts, visibleCount) {
      if (visibleCount > 0) {
        dom.emptyState.hidden = true;
        return;
      }

      dom.emptyState.hidden = false;
      if (state.searchQuery.trim()) {
        dom.emptyTitle.textContent = "No matching tasks";
        dom.emptyDescription.textContent = `No tasks match "${state.searchQuery.trim()}".`;
        return;
      }

      if (counts.all === 0) {
        dom.emptyTitle.textContent = "No tasks yet";
        dom.emptyDescription.textContent = "Add a task above to start organizing your day.";
      } else if (state.filter === "active") {
        dom.emptyTitle.textContent = "All caught up!";
        dom.emptyDescription.textContent = "You have no active tasks remaining.";
      } else if (state.filter === "completed") {
        dom.emptyTitle.textContent = "No completed tasks yet";
        dom.emptyDescription.textContent = "Check off a task to see it here.";
      }
    }

    function render() {
      const counts = getTaskCounts();
      const visibleTasks = getVisibleTasks();
      const todayIso = getTodayIsoDate();

      // Update filter tabs and badges
      dom.filterTabs.querySelectorAll(".filter-tab").forEach((tab) => {
        const filterName = tab.dataset.filter;
        const isActive = filterName === state.filter;
        tab.classList.toggle("is-active", isActive);
        tab.setAttribute("aria-selected", String(isActive));
        const badge = tab.querySelector(".tab-badge");
        if (badge) {
          badge.textContent = String(counts[filterName] ?? 0);
        }
      });

      // Sync sort control
      dom.sortSelect.value = state.sortBy;

      // Update progress summary
      const itemWord = counts.active === 1 ? "item" : "items";
      dom.activeCount.textContent = `${counts.active} ${itemWord} left`;
      const percentage = counts.all === 0 ? 0 : Math.round((counts.completed / counts.all) * 100);
      dom.completionRate.textContent = `${percentage}% complete`;
      dom.progressFill.style.width = `${percentage}%`;
      dom.progressTrack.setAttribute("aria-valuenow", String(percentage));

      // Render dynamic DOM list via DocumentFragment
      const fragment = document.createDocumentFragment();
      visibleTasks.forEach((task) => {
        const itemEl =
          state.editingId === task.id
            ? createEditTaskElement(task)
            : createDisplayTaskElement(task, todayIso);
        fragment.appendChild(itemEl);
      });
      dom.taskList.replaceChildren(fragment);

      // Focus active inline edit input if present
      if (state.editingId) {
        const activeInput = dom.taskList.querySelector(".edit-input");
        if (activeInput) {
          activeInput.focus();
          activeInput.setSelectionRange(activeInput.value.length, activeInput.value.length);
        }
      }

      // Empty state and footer controls
      renderEmptyState(counts, visibleTasks.length);
      dom.listFooter.hidden = counts.all === 0;
      const allCompleted = counts.all > 0 && counts.active === 0;
      dom.toggleAllBtn.textContent = allCompleted ? "Mark all active" : "Mark all complete";
      dom.clearCompletedBtn.hidden = counts.completed === 0;
      dom.completedClearCount.textContent = String(counts.completed);
    }

    function commitAndRender() {
      saveStateToStorage();
      render();
    }

    function commitEdit(taskItemEl) {
      if (!taskItemEl) return;
      const id = taskItemEl.dataset.id;
      const inputEl = taskItemEl.querySelector(".edit-input");
      const priorityEl = taskItemEl.querySelector(".edit-priority");
      const dueEl = taskItemEl.querySelector(".edit-due");
      if (!inputEl) return;

      const result = updateTask(id, {
        title: inputEl.value,
        priority: priorityEl ? priorityEl.value : undefined,
        dueDate: dueEl ? dueEl.value : "",
      });

      if (!result.ok) {
        setFormError(result.error);
        inputEl.focus();
        return;
      }

      setFormError("");
      state.editingId = null;
      commitAndRender();
    }

    // --- Event Listeners ---

    dom.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const result = createTask({
        title: dom.taskInput.value,
        priority: dom.taskPriority.value,
        dueDate: dom.taskDue.value,
      });

      if (!result.ok) {
        setFormError(result.error);
        dom.taskInput.focus();
        return;
      }

      setFormError("");
      dom.taskInput.value = "";
      dom.taskDue.value = "";
      dom.taskPriority.value = "medium";
      if (state.filter === "completed") {
        state.filter = "all";
      }
      commitAndRender();
      dom.taskInput.focus();
    });

    dom.taskInput.addEventListener("input", () => {
      if (dom.formError.textContent) {
        setFormError("");
      }
    });

    // Delegated filter tab switching
    dom.filterTabs.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-filter]");
      if (!tab) return;
      if (setFilter(tab.dataset.filter)) {
        commitAndRender();
      }
    });

    dom.searchInput.addEventListener("input", (event) => {
      state.searchQuery = event.target.value;
      render();
    });

    dom.sortSelect.addEventListener("change", (event) => {
      state.sortBy = event.target.value;
      commitAndRender();
    });

    // Delegated task list interactions (clicks)
    dom.taskList.addEventListener("click", (event) => {
      const actionEl = event.target.closest("[data-action]");
      if (!actionEl) return;
      const taskItem = actionEl.closest(".task-item");
      if (!taskItem) return;

      const id = taskItem.dataset.id;
      const action = actionEl.dataset.action;

      if (action === "edit") {
        setFormError("");
        state.editingId = id;
        render();
      } else if (action === "delete") {
        setFormError("");
        if (deleteTask(id)) {
          commitAndRender();
        }
      } else if (action === "save-edit") {
        commitEdit(taskItem);
      } else if (action === "cancel-edit") {
        setFormError("");
        state.editingId = null;
        render();
      }
    });

    // Delegated task list checkbox changes
    dom.taskList.addEventListener("change", (event) => {
      const target = event.target;
      if (!target.matches('[data-action="toggle"]')) return;
      const taskItem = target.closest(".task-item");
      if (!taskItem) return;
      if (toggleTaskCompletion(taskItem.dataset.id)) {
        commitAndRender();
      }
    });

    // Delegated double-click to edit task title
    dom.taskList.addEventListener("dblclick", (event) => {
      const titleEl = event.target.closest('[data-action="start-edit"]');
      if (!titleEl) return;
      const taskItem = titleEl.closest(".task-item");
      if (!taskItem) return;
      setFormError("");
      state.editingId = taskItem.dataset.id;
      render();
    });

    // Delegated keyboard shortcuts inside inline edit mode
    dom.taskList.addEventListener("keydown", (event) => {
      const taskItem = event.target.closest(".task-item.is-editing");
      if (!taskItem) return;

      if (event.key === "Enter") {
        event.preventDefault();
        commitEdit(taskItem);
      } else if (event.key === "Escape") {
        event.preventDefault();
        setFormError("");
        state.editingId = null;
        render();
      }
    });

    dom.toggleAllBtn.addEventListener("click", () => {
      if (toggleAllTasks()) {
        commitAndRender();
      }
    });

    dom.clearCompletedBtn.addEventListener("click", () => {
      if (clearCompletedTasks() > 0) {
        commitAndRender();
      }
    });

    dom.themeToggle.addEventListener("click", () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const nextTheme = isDark ? "light" : "dark";
      applyTheme(nextTheme);
      try {
        window.localStorage.setItem(THEME_KEY, nextTheme);
      } catch (_) {
        // Ignore storage access errors
      }
    });

    loadTheme();
    loadStateFromStorage();
    render();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initApp);
    } else {
      initApp();
    }
  }

  // Export core state helpers for automated verification in Node if loaded via CommonJS
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      STORAGE_KEY,
      state,
      loadStateFromStorage,
      saveStateToStorage,
      createTask,
      toggleTaskCompletion,
      updateTask,
      deleteTask,
      clearCompletedTasks,
      toggleAllTasks,
      setFilter,
      getTaskCounts,
      getVisibleTasks,
    };
  }
})();
