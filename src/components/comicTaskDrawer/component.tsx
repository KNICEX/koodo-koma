import React, { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  getComicTaskProgress,
  useComicTaskStore,
} from "../../store/useComicTaskStore";
import { resumeComicTasks } from "../../utils/comicTaskRunner";
import "./comicTaskDrawer.css";

const ComicTaskDrawer = () => {
  const isOpen = useComicTaskStore((state) => state.isDrawerOpen);
  const tasks = useComicTaskStore((state) => state.tasks);
  const closeDrawer = useComicTaskStore((state) => state.closeDrawer);
  const cancelTask = useComicTaskStore((state) => state.cancelTask);
  const { t } = useTranslation();
  useEffect(() => {
    resumeComicTasks(tasks);
  }, [tasks]);
  if (!isOpen) return null;

  const taskList = Object.values(tasks).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  const activeCount = taskList.filter((task) =>
    task.status === "queued" || task.status === "running"
  ).length;

  return (
    <>
      <div className="comic-task-drawer-mask" onClick={closeDrawer} />
      <aside className="comic-task-drawer" aria-label={t("Segmentation tasks")}>
        <div className="comic-task-drawer-header">
          <div>
            <h3>{t("Segmentation tasks")}</h3>
            <p>
              {activeCount > 0
                ? t("{{count}} active tasks", { count: activeCount })
                : t("No active tasks")}
            </p>
          </div>
          <button className="comic-task-drawer-close" onClick={closeDrawer}>
            <span className="icon-close" />
          </button>
        </div>
        <div className="comic-task-drawer-list">
          {taskList.length === 0 ? (
            <div className="comic-task-drawer-empty">
              <span className="icon-image" />
              <p>{t("No segmentation tasks yet")}</p>
              <span>{t("Start a task from a comic book menu")}</span>
            </div>
          ) : (
            taskList.map((task) => {
              const progress = getComicTaskProgress(task);
              const isActive =
                task.status === "queued" || task.status === "running";
              return (
                <div className="comic-task-row" key={task.id}>
                  <div className="comic-task-row-main">
                    <div className="comic-task-row-title">{task.bookName}</div>
                    <div className={`comic-task-row-status is-${task.status}`}>
                      <span className="comic-task-status-dot" />
                      <span>
                        {{
                          queued: t("Queued"),
                          running: t("Segmenting"),
                          completed: t("Panels ready"),
                          failed: t("Segmentation failed"),
                          cancelled: t("Cancelled"),
                        }[task.status]}
                      </span>
                      {isActive && task.totalPages > 0 && (
                        <span>
                          {task.completedPages}/{task.totalPages}
                        </span>
                      )}
                    </div>
                  </div>
                  {isActive && (
                    <div className="comic-task-progress-track">
                      <span style={{ width: `${progress}%` }} />
                    </div>
                  )}
                  {task.errorMessage && (
                    <p className="comic-task-error">{t(task.errorMessage)}</p>
                  )}
                  <div className="comic-task-row-actions">
                    {isActive && (
                      <button onClick={() => cancelTask(task.bookKey)}>
                        {t("Cancel task")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
};

export default ComicTaskDrawer;
