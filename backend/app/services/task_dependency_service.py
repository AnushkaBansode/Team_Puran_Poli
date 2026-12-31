"""Pure, deterministic DAG dependency engine for Extension 03.

Completely separate from departmental hand-off loop detection:
- DAG cycles are structural prerequisite loops (e.g., Task A waits for B, B waits for A).
- Hand-off loops are ownership ping-pong loops on an unchanged task (in task_handoff_service).

Enforces:
- No self-dependencies.
- No cross-grievance edges.
- No circular dependencies (returns exact cycle path on rejection).
- Topological ordering (Kahn's algorithm).
- Server-derived READY / BLOCKED effective status & unmet prerequisite list.
"""

from __future__ import annotations

from collections import defaultdict, deque
from typing import Iterable

from fastapi import HTTPException, status

from app.db.department_task_models import DepartmentTask, DepartmentTaskDependency
from app.schemas.department_task_models import EffectiveTaskStatus


def build_dependency_maps(
    edges: Iterable[DepartmentTaskDependency],
) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """Return ``(prereqs_by_dependent, dependents_by_prereq)`` sorted deterministically."""
    prereqs: dict[str, set[str]] = defaultdict(set)
    dependents: dict[str, set[str]] = defaultdict(set)
    for edge in edges:
        prereqs[edge.dependent_task_id].add(edge.prerequisite_task_id)
        dependents[edge.prerequisite_task_id].add(edge.dependent_task_id)
    return (
        {k: sorted(v) for k, v in prereqs.items()},
        {k: sorted(v) for k, v in dependents.items()},
    )


def find_cycle_path(
    adjacency: dict[str, list[str]],
    *,
    start_node: str,
    target_node: str,
) -> list[str] | None:
    """Return shortest path from ``start_node`` to ``target_node`` if reachable (cycle witness)."""
    if start_node == target_node:
        return [start_node, target_node]
    queue: deque[list[str]] = deque([[start_node]])
    visited: set[str] = {start_node}
    while queue:
        path = queue.popleft()
        cur = path[-1]
        for nxt in adjacency.get(cur, ()):
            if nxt == target_node:
                return path + [nxt]
            if nxt not in visited:
                visited.add(nxt)
                queue.append(path + [nxt])
    return None


def validate_new_dependency_edge(
    *,
    tasks_by_id: dict[str, DepartmentTask],
    existing_edges: list[DepartmentTaskDependency],
    grievance_id: str,
    prerequisite_task_id: str,
    dependent_task_id: str,
    allow_completed_or_in_progress_target: bool = False,
) -> None:
    """Validate a candidate prerequisite -> dependent DAG edge strictly."""
    if prerequisite_task_id == dependent_task_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="SELF_DEPENDENCY_FORBIDDEN: A task cannot depend on itself.",
        )

    prereq = tasks_by_id.get(prerequisite_task_id)
    dependent = tasks_by_id.get(dependent_task_id)
    if prereq is None or dependent is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="INVALID_TASK_REFERENCE: Prerequisite or dependent task was not found.",
        )

    if prereq.grievance_id != grievance_id or dependent.grievance_id != grievance_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CROSS_GRIEVANCE_DEPENDENCY_FORBIDDEN: Dependencies must stay within the same grievance.",
        )

    if (
        not allow_completed_or_in_progress_target
        and dependent.status in {"IN_PROGRESS", "COMPLETED"}
        and prereq.status != "COMPLETED"
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "DEPENDENCY_INVALIDATES_ACTIVE_WORK: Cannot add an incomplete prerequisite to a "
                f"task already in status '{dependent.status}'."
            ),
        )

    if any(
        e.prerequisite_task_id == prerequisite_task_id
        and e.dependent_task_id == dependent_task_id
        for e in existing_edges
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="DUPLICATE_DEPENDENCY_EDGE: Dependency already exists.",
        )

    _, dependents_map = build_dependency_maps(existing_edges)
    # Adding edge (prereq -> dependent) creates a cycle iff prereq is already reachable from dependent.
    witness = find_cycle_path(
        dependents_map,
        start_node=dependent_task_id,
        target_node=prerequisite_task_id,
    )
    if witness is not None:
        cycle_display = " -> ".join([prerequisite_task_id, *witness])
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"CIRCULAR_DEPENDENCY_DETECTED: Edge introduces a cycle ({cycle_display}).",
        )


def validate_plan_edges_acyclic(
    edges: list[tuple[str, str]],
    valid_keys: set[str],
) -> list[str]:
    """Validate an in-memory task plan DAG (client_key pairs) and return topological order."""
    adjacency: dict[str, list[str]] = defaultdict(list)
    indegree: dict[str, int] = {k: 0 for k in valid_keys}

    for prereq_key, dep_key in edges:
        if prereq_key not in valid_keys or dep_key not in valid_keys:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"INVALID_PREREQUISITE_KEY: Unknown task key '{prereq_key}' or '{dep_key}'.",
            )
        if prereq_key == dep_key:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"SELF_DEPENDENCY_FORBIDDEN: Task '{dep_key}' cannot depend on itself.",
            )
        if dep_key not in adjacency[prereq_key]:
            adjacency[prereq_key].append(dep_key)
            indegree[dep_key] += 1

    queue = deque(sorted(k for k, deg in indegree.items() if deg == 0))
    order: list[str] = []
    while queue:
        node = queue.popleft()
        order.append(node)
        for nxt in sorted(adjacency.get(node, ())):
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)

    if len(order) != len(valid_keys):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CIRCULAR_DEPENDENCY_DETECTED: Task plan contains a circular prerequisite dependency.",
        )
    return order


def topological_sort_tasks(
    tasks: list[DepartmentTask],
    edges: list[DepartmentTaskDependency],
) -> list[DepartmentTask]:
    """Return tasks ordered deterministically in topological prerequisite order."""
    by_id = {t.task_id: t for t in tasks}
    adjacency: dict[str, list[str]] = defaultdict(list)
    indegree: dict[str, int] = {t.task_id: 0 for t in tasks}
    for e in edges:
        if e.prerequisite_task_id in by_id and e.dependent_task_id in by_id:
            adjacency[e.prerequisite_task_id].append(e.dependent_task_id)
            indegree[e.dependent_task_id] += 1

    queue = deque(sorted(tid for tid, deg in indegree.items() if deg == 0))
    ordered: list[DepartmentTask] = []
    while queue:
        tid = queue.popleft()
        ordered.append(by_id[tid])
        for nxt in sorted(adjacency.get(tid, ())):
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)

    # Fallback append if somehow corrupted externally
    if len(ordered) < len(tasks):
        seen = {t.task_id for t in ordered}
        ordered.extend(t for t in sorted(tasks, key=lambda x: x.task_id) if t.task_id not in seen)
    return ordered


def compute_effective_task_status(
    task: DepartmentTask,
    *,
    tasks_by_id: dict[str, DepartmentTask],
    prereq_ids: list[str],
) -> tuple[EffectiveTaskStatus, list[str]]:
    """Derive server-authoritative READY/BLOCKED status and unmet prerequisites."""
    unmet = [
        pid
        for pid in prereq_ids
        if pid in tasks_by_id and tasks_by_id[pid].status != "COMPLETED"
    ]
    if task.status == "CANCELLED":
        return "CANCELLED", unmet
    if task.status == "COMPLETED":
        return "COMPLETED", unmet
    if task.handoff_frozen or task.status == "ON_HOLD_DISPUTE":
        return "ON_HOLD_DISPUTE", unmet
    if task.status == "IN_PROGRESS":
        # Safe handling when a prerequisite is reopened while task was started:
        if unmet:
            return "BLOCKED", unmet
        return "IN_PROGRESS", []
    if unmet:
        return "BLOCKED", unmet
    return "READY", []
