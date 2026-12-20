import React from "react";
import { useTranslation } from "react-i18next";
import {
  getComicTaskProgress,
  useComicTaskStore,
} from "../../store/useComicTaskStore";
import "./comicTaskStatus.css";

interface ComicTaskStatusProps {
  bookKey: string;
  compact?: boolean;
  reserveSpace?: boolean;
}

const ComicTaskStatus: React.FC<ComicTaskStatusProps> = ({
  bookKey,
  compact,
  reserveSpace,
}) => {
  const task = useComicTaskStore((state) => state.tasks[bookKey]);
  const { t } = useTranslation();
  if (!task) {
    return reserveSpace ? (
      <span className="comic-task-status-slot" aria-hidden="true" />
    ) : null;
  }

  const progress = getComicTaskProgress(task);
  const statusLabel = {
    queued: t("Queued"),
    running: t("Segmenting"),
    completed: t("Panels ready"),
    failed: t("Segmentation failed"),
    cancelled: t("Cancelled"),
  }[task.status];

  const status = (
    <span
      className={`comic-task-status comic-task-status-${task.status}${compact ? " is-compact" : ""}`}
    >
      <span className="comic-task-status-dot" />
      <span>{statusLabel}</span>
      {(task.status === "queued" || task.status === "running") && (
        <span className="comic-task-status-progress">
          {task.totalPages > 0
            ? `${task.completedPages}/${task.totalPages}`
            : `${progress}%`}
        </span>
      )}
    </span>
  );

  return reserveSpace ? (
    <span className="comic-task-status-slot">{status}</span>
  ) : (
    status
  );
};

export default React.memo(ComicTaskStatus);
