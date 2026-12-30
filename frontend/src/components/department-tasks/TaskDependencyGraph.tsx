import { useMemo, useState } from 'react';
import { GitBranch, List, Lock } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { DepartmentTaskOut } from '../../types/departmentTask';
import { getDepartmentTaskCopy } from './departmentTaskCopy';
import { TaskEffectiveStatusBadge } from './TaskStatusCard';

interface PositionedNode {
  task: DepartmentTaskOut;
  layer: number;
  row: number;
  x: number;
  y: number;
}

const NODE_WIDTH = 204;
const NODE_HEIGHT = 68;
const COL_GAP = 56;
const ROW_GAP = 16;
const PADDING = 14;

/**
 * Pure DAG layering from live prerequisite_task_ids.
 * Supports arbitrary task counts, multiple prerequisites, and parallel lanes.
 */
export function computeTaskDagLayers(tasks: DepartmentTaskOut[]): {
  layers: DepartmentTaskOut[][];
  positions: Map<string, PositionedNode>;
  width: number;
  height: number;
} {
  const byId = new Map(tasks.map((t) => [t.task_id, t]));
  const depthMemo = new Map<string, number>();
  const visiting = new Set<string>();

  const getDepth = (id: string): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const task = byId.get(id);
    let depth = 0;
    if (task) {
      for (const prereqId of task.prerequisite_task_ids) {
        if (byId.has(prereqId)) {
          depth = Math.max(depth, getDepth(prereqId) + 1);
        }
      }
    }
    visiting.delete(id);
    depthMemo.set(id, depth);
    return depth;
  };

  const layerBuckets = new Map<number, DepartmentTaskOut[]>();
  for (const task of tasks) {
    const d = getDepth(task.task_id);
    const arr = layerBuckets.get(d) ?? [];
    arr.push(task);
    layerBuckets.set(d, arr);
  }

  const maxLayer = layerBuckets.size > 0 ? Math.max(...Array.from(layerBuckets.keys())) : 0;
  const layers: DepartmentTaskOut[][] = [];
  const positions = new Map<string, PositionedNode>();
  let maxRows = 1;

  for (let l = 0; l <= maxLayer; l += 1) {
    const bucket = (layerBuckets.get(l) ?? []).sort((a, b) => a.title.localeCompare(b.title));
    layers.push(bucket);
    maxRows = Math.max(maxRows, bucket.length);
    bucket.forEach((task, row) => {
      positions.set(task.task_id, {
        task,
        layer: l,
        row,
        x: PADDING + l * (NODE_WIDTH + COL_GAP),
        y: PADDING + row * (NODE_HEIGHT + ROW_GAP),
      });
    });
  }

  const width = Math.max(300, PADDING * 2 + (maxLayer + 1) * NODE_WIDTH + maxLayer * COL_GAP);
  const height = Math.max(110, PADDING * 2 + maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP);
  return { layers, positions, width, height };
}

export interface TaskDependencyGraphProps {
  tasks: DepartmentTaskOut[];
  departmentNames?: Record<string, string>;
  onSelectTask?: (taskId: string) => void;
}

export function TaskDependencyGraph({
  tasks,
  departmentNames = {},
  onSelectTask,
}: TaskDependencyGraphProps) {
  const { language } = useLanguage();
  const copy = getDepartmentTaskCopy(language);
  const [viewMode, setViewMode] = useState<'visual' | 'list'>('visual');

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.task_id, t])), [tasks]);
  const layout = useMemo(() => computeTaskDagLayers(tasks), [tasks]);

  const edges = useMemo(() => {
    const list: Array<{
      id: string;
      from: PositionedNode;
      to: PositionedNode;
      unmet: boolean;
    }> = [];
    for (const task of tasks) {
      const target = layout.positions.get(task.task_id);
      if (!target) continue;
      for (const prereqId of task.prerequisite_task_ids) {
        const source = layout.positions.get(prereqId);
        if (!source) continue;
        list.push({
          id: `${prereqId}->${task.task_id}`,
          from: source,
          to: target,
          unmet: task.unmet_prerequisite_ids.includes(prereqId),
        });
      }
    }
    return list;
  }, [tasks, layout.positions]);

  if (tasks.length === 0) {
    return (
      <div className="rounded-md border border-slate-300 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
        {copy.graphEmpty}
      </div>
    );
  }

  const accentBarClass = (status: DepartmentTaskOut['effective_status']) => {
    switch (status) {
      case 'COMPLETED':
        return 'fill-emerald-700 dark:fill-emerald-500';
      case 'IN_PROGRESS':
        return 'fill-[#2A6F8E] dark:fill-sky-500';
      case 'BLOCKED':
        return 'fill-amber-600 dark:fill-amber-500';
      case 'ON_HOLD_DISPUTE':
        return 'fill-red-700 dark:fill-red-500';
      case 'CANCELLED':
        return 'fill-slate-400 dark:fill-slate-600';
      default:
        return 'fill-[#0F2747] dark:fill-slate-400';
    }
  };

  return (
    <section
      aria-label={copy.graphTitle}
      className="rounded-md border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-slate-700 dark:bg-slate-800/80">
        <div>
          <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#0F2747] dark:text-slate-100">
            <GitBranch className="h-3.5 w-3.5 text-[#1D6F72] dark:text-teal-400" aria-hidden="true" />
            {copy.graphTitle}
          </h4>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {copy.graphSubtitle} {copy.graphParallelNote}
          </p>
        </div>
        <div className="inline-flex rounded border border-slate-300 bg-white text-[11px] dark:border-slate-600 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setViewMode('visual')}
            aria-pressed={viewMode === 'visual'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold ${
              viewMode === 'visual'
                ? 'bg-[#0F2747] text-white dark:bg-slate-700'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <GitBranch className="h-3 w-3" aria-hidden="true" />
            {copy.graphViewVisual}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-pressed={viewMode === 'list'}
            className={`inline-flex items-center gap-1 border-l border-slate-300 px-2.5 py-1 font-semibold dark:border-slate-600 ${
              viewMode === 'list'
                ? 'bg-[#0F2747] text-white dark:bg-slate-700'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <List className="h-3 w-3" aria-hidden="true" />
            {copy.graphViewList}
          </button>
        </div>
      </div>

      {viewMode === 'visual' && (
        <div className="overflow-x-auto bg-white p-2 dark:bg-slate-950/60">
          <svg
            role="img"
            aria-label={copy.graphA11ySummary}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="h-auto min-w-[300px] w-full"
            style={{ maxWidth: `${layout.width}px` }}
          >
            <defs>
              <marker
                id="ext03-arrow-met"
                markerWidth="7"
                markerHeight="7"
                refX="6"
                refY="3.5"
                orient="auto"
              >
                <path d="M0,0.5 L6.5,3.5 L0,6.5 Z" className="fill-emerald-700 dark:fill-emerald-500" />
              </marker>
              <marker
                id="ext03-arrow-unmet"
                markerWidth="7"
                markerHeight="7"
                refX="6"
                refY="3.5"
                orient="auto"
              >
                <path d="M0,0.5 L6.5,3.5 L0,6.5 Z" className="fill-amber-700 dark:fill-amber-500" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const x1 = edge.from.x + NODE_WIDTH;
              const y1 = edge.from.y + NODE_HEIGHT / 2;
              const x2 = edge.to.x;
              const y2 = edge.to.y + NODE_HEIGHT / 2;
              const midX = (x1 + x2) / 2;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray={edge.unmet ? '4 3' : undefined}
                  markerEnd={edge.unmet ? 'url(#ext03-arrow-unmet)' : 'url(#ext03-arrow-met)'}
                  className={
                    edge.unmet
                      ? 'stroke-amber-700 dark:stroke-amber-500'
                      : 'stroke-emerald-700 dark:stroke-emerald-500'
                  }
                />
              );
            })}

            {Array.from(layout.positions.values()).map((node) => {
              const deptLabel =
                departmentNames[node.task.department_id] ?? node.task.department_id;
              const shortTitle =
                node.task.title.length > 26
                  ? `${node.task.title.slice(0, 25)}…`
                  : node.task.title;
              return (
                <g
                  key={node.task.task_id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={onSelectTask ? () => onSelectTask(node.task.task_id) : undefined}
                  className={onSelectTask ? 'cursor-pointer' : undefined}
                  tabIndex={onSelectTask ? 0 : undefined}
                  role={onSelectTask ? 'button' : undefined}
                  aria-label={`${node.task.title} (${deptLabel}): ${copy.statusLabels[node.task.effective_status]}`}
                  onKeyDown={
                    onSelectTask
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectTask(node.task.task_id);
                          }
                        }
                      : undefined
                  }
                >
                  <rect
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    rx={4}
                    strokeWidth={1}
                    className="fill-slate-50 stroke-slate-300 dark:fill-slate-900 dark:stroke-slate-600"
                  />
                  <rect
                    width={5}
                    height={NODE_HEIGHT}
                    rx={2}
                    className={accentBarClass(node.task.effective_status)}
                  />
                  <text
                    x={12}
                    y={19}
                    fontSize={9.5}
                    fontWeight={600}
                    className="fill-slate-600 dark:fill-slate-400"
                  >
                    {deptLabel.length > 29 ? `${deptLabel.slice(0, 28)}…` : deptLabel}
                  </text>
                  <text
                    x={12}
                    y={38}
                    fontSize={11.5}
                    fontWeight={700}
                    className="fill-[#0F2747] dark:fill-slate-100"
                  >
                    {shortTitle}
                  </text>
                  <text
                    x={12}
                    y={56}
                    fontSize={10}
                    fontWeight={600}
                    className="fill-slate-700 dark:fill-slate-300"
                  >
                    {copy.statusLabels[node.task.effective_status]}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {/* Accessible stage list always rendered in list mode and exposed to screen readers */}
      <div className={viewMode === 'list' ? 'space-y-2.5 p-3' : 'sr-only'}>
        {layout.layers.map((layerTasks, idx) => (
          <div key={idx} className="space-y-1.5">
            <h5 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
              {copy.graphLayerLabel} {idx + 1}
            </h5>
            <ul className="divide-y divide-slate-200 rounded border border-slate-300 dark:divide-slate-700 dark:border-slate-700">
              {layerTasks.map((task) => {
                const deptLabel = departmentNames[task.department_id] ?? task.department_id;
                const unmetNames = task.unmet_prerequisite_ids
                  .map((pid) => taskById.get(pid)?.title ?? pid)
                  .join(', ');
                const allPrereqNames = task.prerequisite_task_ids
                  .map((pid) => taskById.get(pid)?.title ?? pid)
                  .join(', ');
                return (
                  <li
                    key={task.task_id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-2 text-xs dark:bg-slate-900"
                  >
                    <div>
                      <p className="font-semibold text-[#0F2747] dark:text-slate-100">
                        {task.title}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        {deptLabel} —{' '}
                        {allPrereqNames ? (
                          unmetNames ? (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-200">
                              <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                              {copy.graphWaitingOn}: {unmetNames}
                            </span>
                          ) : (
                            `${copy.prerequisitesLabel}: ${allPrereqNames}`
                          )
                        ) : (
                          copy.graphNoDeps
                        )}
                      </p>
                    </div>
                    <TaskEffectiveStatusBadge status={task.effective_status} />
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
