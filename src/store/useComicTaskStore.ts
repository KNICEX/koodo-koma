import { create } from "zustand";

export type ComicTaskStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface ComicTask {
  id: string;
  runId: string;
  bookKey: string;
  bookName: string;
  status: ComicTaskStatus;
  totalPages: number;
  completedPages: number;
  failedPages: number;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

interface ComicTaskState {
  tasks: Record<string, ComicTask>;
  isDrawerOpen: boolean;
  startTask: (book: {
    key: string;
    name: string;
    page?: number;
  }) => ComicTask;
  cancelTask: (bookKey: string) => void;
  hydrateCompletedTask: (book: {
    key: string;
    name: string;
    page: number;
  }) => void;
  updateTask: (bookKey: string, patch: Partial<ComicTask>) => void;
  openDrawer: () => void;
  closeDrawer: () => void;
}

const STORAGE_KEY = "koodo-koma.comic-segmentation-tasks";

const readTasks = (): Record<string, ComicTask> => {
  if (typeof window === "undefined") return {};
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    const parsed = value ? JSON.parse(value) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).map(([bookKey, task]) => {
        const taskRecord = (
          task && typeof task === "object" ? task : {}
        ) as Partial<ComicTask>;
        return [
          bookKey,
          {
            ...taskRecord,
            runId:
              typeof taskRecord.runId === "string"
                ? taskRecord.runId
                : `comic-run-${bookKey}-${Date.now()}`,
          },
        ];
      })
    ) as Record<string, ComicTask>;
  } catch (error) {
    console.warn("Failed to load comic segmentation tasks", error);
    return {};
  }
};

const persistTasks = (tasks: Record<string, ComicTask>) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  } catch (error) {
    console.warn("Failed to save comic segmentation tasks", error);
  }
};

const now = () => Date.now();
const createRunId = (bookKey: string) =>
  `comic-run-${bookKey}-${now()}-${Math.random().toString(36).slice(2, 8)}`;

export const useComicTaskStore = create<ComicTaskState>((set, get) => ({
  tasks: readTasks(),
  isDrawerOpen: false,
  startTask: (book) => {
    const timestamp = now();
    const previous = get().tasks[book.key];
    const task: ComicTask = {
      id: previous?.id || `comic-task-${book.key}-${timestamp}`,
      runId: createRunId(book.key),
      bookKey: book.key,
      bookName: book.name,
      status: "queued",
      totalPages: Math.max(0, Number(book.page) || previous?.totalPages || 0),
      completedPages: 0,
      failedPages: 0,
      errorMessage: undefined,
      createdAt: previous?.createdAt || timestamp,
      updatedAt: timestamp,
    };
    const tasks = { ...get().tasks, [book.key]: task };
    persistTasks(tasks);
    set({ tasks });
    return task;
  },
  cancelTask: (bookKey) => {
    const current = get().tasks[bookKey];
    if (!current) return;
    const next: ComicTask = {
      ...current,
      status: "cancelled",
      updatedAt: now(),
    };
    const tasks = {
      ...get().tasks,
      [bookKey]: next,
    };
    persistTasks(tasks);
    set({ tasks });
  },
  hydrateCompletedTask: (book) => {
    const timestamp = now();
    const previous = get().tasks[book.key];
    const pageCount = Math.max(0, book.page);
    const task: ComicTask = {
      id: previous?.id || `comic-task-${book.key}-${timestamp}`,
      runId: previous?.runId || createRunId(book.key),
      bookKey: book.key,
      bookName: book.name,
      status: "completed",
      totalPages: pageCount || previous?.totalPages || 0,
      completedPages: pageCount || previous?.completedPages || 0,
      failedPages: 0,
      errorMessage: undefined,
      createdAt: previous?.createdAt || timestamp,
      updatedAt: timestamp,
    };
    const tasks = { ...get().tasks, [book.key]: task };
    persistTasks(tasks);
    set({ tasks });
  },
  updateTask: (bookKey, patch) => {
    const current = get().tasks[bookKey];
    if (!current) return;
    const tasks = {
      ...get().tasks,
      [bookKey]: { ...current, ...patch, updatedAt: now() },
    };
    persistTasks(tasks);
    set({ tasks });
  },
  openDrawer: () => set({ isDrawerOpen: true }),
  closeDrawer: () => set({ isDrawerOpen: false }),
}));

export const getComicTaskProgress = (task?: ComicTask) => {
  if (!task || task.totalPages <= 0) return 0;
  return Math.min(100, Math.round((task.completedPages / task.totalPages) * 100));
};
