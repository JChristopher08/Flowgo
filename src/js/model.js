import { DEFAULT_LAYOUT_SETTINGS, NODE_TYPES } from './constants.js';

let _idCounter = 1;

export function generateId(prefix = 'n') {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${Date.now().toString(36)}_${(_idCounter++).toString(36)}_${rand}`;
}

export function cloneProject(project) {
  return JSON.parse(JSON.stringify(project));
}

export function formatSubroutineStartLabel(name) {
  const clean = (name || 'Subroutine').trim() || 'Subroutine';
  return `Subroutine Start: ${clean}`;
}

export function extractSubroutineNameFromStart(label) {
  const raw = (label || '').trim();
  const stripped = raw.replace(/^subroutine\s+start\s*:\s*/i, '').trim();
  return stripped || 'Subroutine';
}

export function createNewProject(title = 'Untitled Flow') {
  const now = new Date().toISOString();
  const rootId = 'n_start';
  return {
    format: 'flowgo',
    version: '1.0.0',
    metadata: {
      title,
      createdAt: now,
      updatedAt: now,
    },
    layout: { ...DEFAULT_LAYOUT_SETTINGS },
    main: {
      id: 'main',
      title: 'Main Flow',
      rootId,
      nodes: {
        [rootId]: {
          id: rootId,
          type: NODE_TYPES.START,
          label: 'Start',
        },
      },
      edges: [],
    },
    subroutines: [],
  };
}

export function getAllLanes(project) {
  return [project.main, ...(project.subroutines || [])];
}

export function findLaneById(project, laneId) {
  if (project.main.id === laneId) return project.main;
  return (project.subroutines || []).find((s) => s.id === laneId) || null;
}

export function findLaneByNodeId(project, nodeId) {
  if (project.main.nodes[nodeId]) return project.main;
  for (const sub of project.subroutines || []) {
    if (sub.nodes[nodeId]) return sub;
  }
  return null;
}

export function getNode(project, nodeId) {
  const lane = findLaneByNodeId(project, nodeId);
  return lane ? lane.nodes[nodeId] : null;
}

export function getIncomingFlowEdge(lane, nodeId) {
  return lane.edges.find((e) => e.kind === 'flow' && e.to === nodeId) || null;
}

export function getOutgoingEdges(lane, nodeId, kind = null) {
  return lane.edges.filter((e) => e.from === nodeId && (!kind || e.kind === kind));
}

export function getOutgoingEdgeByPort(lane, nodeId, port) {
  return lane.edges.find((e) => e.from === nodeId && e.port === port) || null;
}

export function getChildFlowEdge(lane, nodeId, port = 'out') {
  return lane.edges.find((e) => e.kind === 'flow' && e.from === nodeId && e.port === port) || null;
}

export function getSubroutineCallers(project, subroutineId) {
  const callers = [];
  for (const lane of getAllLanes(project)) {
    for (const node of Object.values(lane.nodes)) {
      if (node.type === NODE_TYPES.SUBROUTINE && node.subroutineId === subroutineId) {
        callers.push({ laneId: lane.id, nodeId: node.id, node });
      }
    }
  }
  return callers;
}

/**
 * Returns valid loop targets in the same lane as sourceNodeId.
 * Upstream ancestors are listed first (closest-to-root or nearest upstream) followed by other non-placeholder nodes.
 */
export function getEligibleLoopTargets(project, sourceNodeId) {
  const lane = findLaneByNodeId(project, sourceNodeId);
  if (!lane) return [];
  const sourceNode = lane.nodes[sourceNodeId];
  if (!sourceNode) return [];

  // If source is a placeholder, treat its parent decision as the logical origin for ancestor tracing
  let cursorId = sourceNodeId;
  if (sourceNode.type === NODE_TYPES.PLACEHOLDER) {
    const inc = getIncomingFlowEdge(lane, sourceNodeId);
    cursorId = inc ? inc.from : sourceNodeId;
  }

  const ancestorIds = [];
  const visited = new Set([sourceNodeId]);
  let walk = cursorId;
  while (walk) {
    if (walk !== sourceNodeId && !visited.has(walk)) {
      const n = lane.nodes[walk];
      if (n && n.type !== NODE_TYPES.PLACEHOLDER && n.type !== NODE_TYPES.END) {
        ancestorIds.push(walk);
      }
      visited.add(walk);
    }
    const parentEdge = getIncomingFlowEdge(lane, walk);
    walk = parentEdge ? parentEdge.from : null;
  }

  // Gather any remaining non-placeholder, non-end nodes in BFS order from root
  const otherIds = [];
  const queue = [lane.rootId];
  const seen = new Set([lane.rootId]);
  while (queue.length > 0) {
    const id = queue.shift();
    if (!visited.has(id)) {
      const n = lane.nodes[id];
      if (n && n.type !== NODE_TYPES.PLACEHOLDER && n.type !== NODE_TYPES.END) {
        otherIds.push(id);
      }
    }
    for (const e of lane.edges) {
      if (e.kind === 'flow' && e.from === id && !seen.has(e.to)) {
        seen.add(e.to);
        queue.push(e.to);
      }
    }
  }

  return [
    ...ancestorIds.map((id) => ({ id, node: lane.nodes[id], relation: 'upstream' })),
    ...otherIds.map((id) => ({ id, node: lane.nodes[id], relation: 'branch' })),
  ];
}

function createPlaceholderNode(port) {
  return {
    id: generateId('ph'),
    type: NODE_TYPES.PLACEHOLDER,
    label: port === 'yes' ? 'Add Yes step' : 'Add No step',
    branchPort: port,
  };
}

function createSubroutineLane(name, callerNodeId) {
  const subId = generateId('sub');
  const startId = generateId('n');
  const cleanName = (name || 'Subroutine').trim() || 'Subroutine';
  return {
    id: subId,
    name: cleanName,
    callerNodeIds: callerNodeId ? [callerNodeId] : [],
    rootId: startId,
    nodes: {
      [startId]: {
        id: startId,
        type: NODE_TYPES.START,
        label: formatSubroutineStartLabel(cleanName),
        isSubroutineStart: true,
      },
    },
    edges: [],
  };
}

function syncSubroutineCallerIds(project) {
  for (const sub of project.subroutines) {
    sub.callerNodeIds = getSubroutineCallers(project, sub.id).map((c) => c.nodeId);
  }
}

function cleanupOrphanedSubroutines(project) {
  syncSubroutineCallerIds(project);
  // Keep subroutines that still have at least one caller
  let changed = true;
  while (changed) {
    changed = false;
    const before = project.subroutines.length;
    project.subroutines = project.subroutines.filter((sub) => {
      const callers = getSubroutineCallers(project, sub.id);
      return callers.length > 0;
    });
    if (project.subroutines.length !== before) {
      changed = true;
      syncSubroutineCallerIds(project);
    }
  }
}

function attachDecisionPlaceholders(lane, decisionNodeId) {
  const yesPh = createPlaceholderNode('yes');
  const noPh = createPlaceholderNode('no');
  lane.nodes[yesPh.id] = yesPh;
  lane.nodes[noPh.id] = noPh;
  lane.edges.push(
    {
      id: generateId('e'),
      from: decisionNodeId,
      to: yesPh.id,
      port: 'yes',
      kind: 'flow',
      label: 'Yes',
    },
    {
      id: generateId('e'),
      from: decisionNodeId,
      to: noPh.id,
      port: 'no',
      kind: 'flow',
      label: 'No',
    }
  );
  return { yesPh, noPh };
}

/**
 * Adds a new node after (or replacing) anchorNodeId.
 * Returns { project, createdNodeId, createdSubroutineId, focusNodeId }.
 */
export function addNode(project, anchorNodeId, nodeType, options = {}) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, anchorNodeId);
  if (!lane) return { project, createdNodeId: null, error: 'Node not found' };

  const anchor = lane.nodes[anchorNodeId];
  const isSubLane = lane.id !== 'main';
  const defaultLabels = {
    [NODE_TYPES.PROCESS]: 'Process step',
    [NODE_TYPES.DECISION]: 'Condition?',
    [NODE_TYPES.IO]: 'Read / Write data',
    [NODE_TYPES.SUBROUTINE]: `Subroutine ${(next.subroutines.length + 1)}`,
    [NODE_TYPES.END]: isSubLane ? 'Return' : 'End',
  };

  const label = options.label ?? defaultLabels[nodeType] ?? 'Step';
  const newNodeId = generateId('n');
  const newNode = {
    id: newNodeId,
    type: nodeType,
    label,
  };

  if (nodeType === NODE_TYPES.DECISION) {
    newNode.branchOrder = ['yes', 'no'];
  }

  let createdSubroutineId = null;
  if (nodeType === NODE_TYPES.SUBROUTINE) {
    const subLane = createSubroutineLane(label, newNodeId);
    newNode.subroutineId = subLane.id;
    next.subroutines.push(subLane);
    createdSubroutineId = subLane.id;
  }

  // Case 1: Replacing an interactive Decision placeholder slot in-place
  if (anchor.type === NODE_TYPES.PLACEHOLDER) {
    const incoming = getIncomingFlowEdge(lane, anchorNodeId);
    if (!incoming) {
      return { project, createdNodeId: null, error: 'Orphan placeholder' };
    }
    delete lane.nodes[anchorNodeId];
    lane.nodes[newNodeId] = newNode;
    incoming.to = newNodeId;

    if (nodeType === NODE_TYPES.DECISION) {
      attachDecisionPlaceholders(lane, newNodeId);
    }

    next.metadata.updatedAt = new Date().toISOString();
    syncSubroutineCallerIds(next);
    return {
      project: next,
      createdNodeId: newNodeId,
      createdSubroutineId,
      focusNodeId: newNodeId,
    };
  }

  // Case 2: Cannot append after an End/Return terminal
  if (anchor.type === NODE_TYPES.END) {
    return { project, createdNodeId: null, error: 'Cannot add after an End / Return terminal' };
  }

  // Case 3: Anchor is a Decision -> target a specific branch port ('yes' or 'no')
  if (anchor.type === NODE_TYPES.DECISION) {
    const targetPort = options.port || 'yes';
    const branchEdge = getOutgoingEdgeByPort(lane, anchorNodeId, targetPort);
    if (branchEdge && branchEdge.kind === 'flow') {
      const branchTarget = lane.nodes[branchEdge.to];
      if (branchTarget && branchTarget.type === NODE_TYPES.PLACEHOLDER) {
        return addNode(project, branchTarget.id, nodeType, options);
      }
      // Splice before existing branch child
      if (nodeType === NODE_TYPES.END) {
        return { project, createdNodeId: null, error: 'Branch already has downstream steps' };
      }
      const oldChildId = branchEdge.to;
      lane.nodes[newNodeId] = newNode;
      branchEdge.to = newNodeId;

      if (nodeType === NODE_TYPES.DECISION) {
        const noPh = createPlaceholderNode('no');
        lane.nodes[noPh.id] = noPh;
        lane.edges.push(
          {
            id: generateId('e'),
            from: newNodeId,
            to: oldChildId,
            port: 'yes',
            kind: 'flow',
            label: 'Yes',
          },
          {
            id: generateId('e'),
            from: newNodeId,
            to: noPh.id,
            port: 'no',
            kind: 'flow',
            label: 'No',
          }
        );
      } else {
        lane.edges.push({
          id: generateId('e'),
          from: newNodeId,
          to: oldChildId,
          port: 'out',
          kind: 'flow',
        });
      }

      next.metadata.updatedAt = new Date().toISOString();
      syncSubroutineCallerIds(next);
      return {
        project: next,
        createdNodeId: newNodeId,
        createdSubroutineId,
        focusNodeId: newNodeId,
      };
    }

    // If the Decision port had a loop edge, splice or replace
    if (branchEdge && branchEdge.kind === 'loop') {
      lane.nodes[newNodeId] = newNode;
      const oldLoopTarget = branchEdge.to;
      branchEdge.kind = 'flow';
      branchEdge.to = newNodeId;
      if (nodeType === NODE_TYPES.DECISION) {
        attachDecisionPlaceholders(lane, newNodeId);
      } else if (nodeType !== NODE_TYPES.END) {
        lane.edges.push({
          id: generateId('e'),
          from: newNodeId,
          to: oldLoopTarget,
          port: 'out',
          kind: 'loop',
          label: 'Loop',
        });
      }
      next.metadata.updatedAt = new Date().toISOString();
      syncSubroutineCallerIds(next);
      return {
        project: next,
        createdNodeId: newNodeId,
        createdSubroutineId,
        focusNodeId: newNodeId,
      };
    }
  }

  // Case 4: Standard single-output node (start, process, io, subroutine)
  const existingOut = getOutgoingEdgeByPort(lane, anchorNodeId, 'out');
  if (existingOut && existingOut.kind === 'flow') {
    if (nodeType === NODE_TYPES.END) {
      return {
        project,
        createdNodeId: null,
        error: 'Cannot insert End before existing downstream nodes',
      };
    }
    const oldChildId = existingOut.to;
    lane.nodes[newNodeId] = newNode;
    existingOut.to = newNodeId;

    if (nodeType === NODE_TYPES.DECISION) {
      const noPh = createPlaceholderNode('no');
      lane.nodes[noPh.id] = noPh;
      lane.edges.push(
        {
          id: generateId('e'),
          from: newNodeId,
          to: oldChildId,
          port: 'yes',
          kind: 'flow',
          label: 'Yes',
        },
        {
          id: generateId('e'),
          from: newNodeId,
          to: noPh.id,
          port: 'no',
          kind: 'flow',
          label: 'No',
        }
      );
    } else {
      lane.edges.push({
        id: generateId('e'),
        from: newNodeId,
        to: oldChildId,
        port: 'out',
        kind: 'flow',
      });
    }
  } else if (existingOut && existingOut.kind === 'loop') {
    const oldLoopTarget = existingOut.to;
    lane.nodes[newNodeId] = newNode;
    existingOut.kind = 'flow';
    existingOut.to = newNodeId;
    delete existingOut.label;

    if (nodeType === NODE_TYPES.DECISION) {
      attachDecisionPlaceholders(lane, newNodeId);
    } else if (nodeType !== NODE_TYPES.END) {
      lane.edges.push({
        id: generateId('e'),
        from: newNodeId,
        to: oldLoopTarget,
        port: 'out',
        kind: 'loop',
        label: 'Loop',
      });
    }
  } else {
    // Leaf node -> clean append
    lane.nodes[newNodeId] = newNode;
    lane.edges.push({
      id: generateId('e'),
      from: anchorNodeId,
      to: newNodeId,
      port: 'out',
      kind: 'flow',
    });
    if (nodeType === NODE_TYPES.DECISION) {
      attachDecisionPlaceholders(lane, newNodeId);
    }
  }

  next.metadata.updatedAt = new Date().toISOString();
  syncSubroutineCallerIds(next);
  return {
    project: next,
    createdNodeId: newNodeId,
    createdSubroutineId,
    focusNodeId: newNodeId,
  };
}

/**
 * Connects sourceNodeId (or replaces a placeholder) with an orthogonal loop/connect edge to targetNodeId.
 */
export function connectLoopEdge(project, sourceNodeId, targetNodeId, options = {}) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, sourceNodeId);
  if (!lane || !lane.nodes[targetNodeId]) {
    return { project, edgeId: null, error: 'Source and target must be in the same flow lane' };
  }

  const source = lane.nodes[sourceNodeId];
  const target = lane.nodes[targetNodeId];
  if (target.type === NODE_TYPES.PLACEHOLDER) {
    return { project, edgeId: null, error: 'Cannot connect loop to a placeholder' };
  }
  if (sourceNodeId === targetNodeId) {
    return { project, edgeId: null, error: 'Cannot loop a node directly to itself' };
  }
  if (source.type === NODE_TYPES.END) {
    return { project, edgeId: null, error: 'Cannot connect out of an End / Return terminal' };
  }

  let focusNodeId = sourceNodeId;
  let edgeId = null;

  if (source.type === NODE_TYPES.PLACEHOLDER) {
    const inc = getIncomingFlowEdge(lane, sourceNodeId);
    if (!inc) return { project, edgeId: null, error: 'Orphan placeholder' };
    delete lane.nodes[sourceNodeId];
    inc.to = targetNodeId;
    inc.kind = 'loop';
    // Keep Yes/No label on decision loop edge
    edgeId = inc.id;
    focusNodeId = inc.from;
  } else if (source.type === NODE_TYPES.DECISION) {
    const port = options.port || 'no';
    const existing = getOutgoingEdgeByPort(lane, sourceNodeId, port);
    if (existing && existing.kind === 'flow') {
      const targetNode = lane.nodes[existing.to];
      if (targetNode && targetNode.type === NODE_TYPES.PLACEHOLDER) {
        return connectLoopEdge(project, targetNode.id, targetNodeId, options);
      }
      return { project, edgeId: null, error: 'Branch already has downstream nodes; delete or select leaf first' };
    }
    if (existing && existing.kind === 'loop') {
      existing.to = targetNodeId;
      edgeId = existing.id;
    } else {
      edgeId = generateId('e');
      lane.edges.push({
        id: edgeId,
        from: sourceNodeId,
        to: targetNodeId,
        port,
        kind: 'loop',
        label: port === 'yes' ? 'Yes' : 'No',
      });
    }
  } else {
    const existing = getOutgoingEdgeByPort(lane, sourceNodeId, 'out');
    if (existing && existing.kind === 'flow') {
      return { project, edgeId: null, error: 'Node already has a downstream step; add loop from a leaf node' };
    }
    if (existing && existing.kind === 'loop') {
      existing.to = targetNodeId;
      edgeId = existing.id;
    } else {
      edgeId = generateId('e');
      lane.edges.push({
        id: edgeId,
        from: sourceNodeId,
        to: targetNodeId,
        port: 'out',
        kind: 'loop',
        label: options.label || 'Loop',
      });
    }
  }

  next.metadata.updatedAt = new Date().toISOString();
  return { project: next, edgeId, focusNodeId };
}

export function deleteLoopEdge(project, edgeId) {
  const next = cloneProject(project);
  for (const lane of getAllLanes(next)) {
    const idx = lane.edges.findIndex((e) => e.id === edgeId && e.kind === 'loop');
    if (idx !== -1) {
      const edge = lane.edges[idx];
      const fromNode = lane.nodes[edge.from];
      if (fromNode && fromNode.type === NODE_TYPES.DECISION && (edge.port === 'yes' || edge.port === 'no')) {
        // Restore placeholder slot so decision stays balanced
        const ph = createPlaceholderNode(edge.port);
        lane.nodes[ph.id] = ph;
        edge.to = ph.id;
        edge.kind = 'flow';
        edge.label = edge.port === 'yes' ? 'Yes' : 'No';
      } else {
        lane.edges.splice(idx, 1);
      }
      next.metadata.updatedAt = new Date().toISOString();
      return { project: next, focusNodeId: edge.from };
    }
  }
  return { project, focusNodeId: null };
}

export function updateNodeLabel(project, nodeId, newLabel) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, nodeId);
  if (!lane) return project;
  const node = lane.nodes[nodeId];
  if (!node || node.type === NODE_TYPES.PLACEHOLDER) return project;

  const trimmed = (newLabel || '').trim();
  const safeLabel = trimmed || (node.type === NODE_TYPES.START ? 'Start' : 'Step');

  if (node.type === NODE_TYPES.SUBROUTINE && node.subroutineId) {
    node.label = safeLabel;
    const subLane = findLaneById(next, node.subroutineId);
    if (subLane) {
      subLane.name = safeLabel;
      const subStart = subLane.nodes[subLane.rootId];
      if (subStart) {
        subStart.label = formatSubroutineStartLabel(safeLabel);
      }
    }
  } else if (node.isSubroutineStart && lane.id !== 'main') {
    const subName = extractSubroutineNameFromStart(safeLabel);
    lane.name = subName;
    node.label = formatSubroutineStartLabel(subName);
    // Sync caller block label(s)
    for (const caller of getSubroutineCallers(next, lane.id)) {
      const callerLane = findLaneById(next, caller.laneId);
      if (callerLane && callerLane.nodes[caller.nodeId]) {
        callerLane.nodes[caller.nodeId].label = subName;
      }
    }
  } else {
    node.label = safeLabel;
  }

  next.metadata.updatedAt = new Date().toISOString();
  return next;
}

function collectSubtreeNodeIds(lane, startId, acc = new Set()) {
  if (acc.has(startId)) return acc;
  acc.add(startId);
  for (const e of lane.edges) {
    if (e.kind === 'flow' && e.from === startId) {
      collectSubtreeNodeIds(lane, e.to, acc);
    }
  }
  return acc;
}

/**
 * Deletes a node safely, splicing linear children or restoring Decision placeholders so the graph stays valid.
 */
export function deleteNode(project, nodeId) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, nodeId);
  if (!lane) return { project, focusNodeId: null };

  const node = lane.nodes[nodeId];
  if (!node) return { project, focusNodeId: null };
  if (node.id === lane.rootId || node.type === NODE_TYPES.PLACEHOLDER) {
    return { project, focusNodeId: nodeId };
  }

  const incoming = getIncomingFlowEdge(lane, nodeId);
  const parentId = incoming ? incoming.from : lane.rootId;
  const parentNode = lane.nodes[parentId];
  const outgoingFlow = lane.edges.filter((e) => e.kind === 'flow' && e.from === nodeId);
  const outgoingLoop = lane.edges.filter((e) => e.kind === 'loop' && e.from === nodeId);

  let removedIds = new Set([nodeId]);
  let focusNodeId = parentId;

  if (node.type === NODE_TYPES.DECISION) {
    const yesEdge = outgoingFlow.find((e) => e.port === 'yes');
    const noEdge = outgoingFlow.find((e) => e.port === 'no');
    const yesIsPlaceholder = !yesEdge || lane.nodes[yesEdge.to]?.type === NODE_TYPES.PLACEHOLDER;
    const noIsPlaceholder = !noEdge || lane.nodes[noEdge.to]?.type === NODE_TYPES.PLACEHOLDER;

    if (yesIsPlaceholder && !noIsPlaceholder && incoming) {
      // Promote No branch cleanly
      if (yesEdge) removedIds.add(yesEdge.to);
      incoming.to = noEdge.to;
      focusNodeId = noEdge.to;
      lane.edges = lane.edges.filter((e) => e.from !== nodeId);
    } else if (noIsPlaceholder && !yesIsPlaceholder && incoming) {
      // Promote Yes branch cleanly
      if (noEdge) removedIds.add(noEdge.to);
      incoming.to = yesEdge.to;
      focusNodeId = yesEdge.to;
      lane.edges = lane.edges.filter((e) => e.from !== nodeId);
    } else {
      // Remove entire decision subtree
      removedIds = collectSubtreeNodeIds(lane, nodeId);
      if (incoming && parentNode && parentNode.type === NODE_TYPES.DECISION) {
        const ph = createPlaceholderNode(incoming.port);
        lane.nodes[ph.id] = ph;
        incoming.to = ph.id;
        focusNodeId = ph.id;
      } else if (incoming) {
        lane.edges = lane.edges.filter((e) => e.id !== incoming.id);
      }
    }
  } else {
    // Linear node or End terminal
    if (outgoingFlow.length === 1 && incoming) {
      const childEdge = outgoingFlow[0];
      incoming.to = childEdge.to;
      focusNodeId = childEdge.to;
      lane.edges = lane.edges.filter((e) => e.id !== childEdge.id);
    } else if (outgoingLoop.length === 1 && incoming && parentNode?.type !== NODE_TYPES.DECISION) {
      // Preserve parent cleanly without re-attaching loop silently
      lane.edges = lane.edges.filter((e) => e.id !== incoming.id && e.from !== nodeId);
    } else if (incoming && parentNode && parentNode.type === NODE_TYPES.DECISION) {
      const ph = createPlaceholderNode(incoming.port);
      lane.nodes[ph.id] = ph;
      incoming.to = ph.id;
      focusNodeId = ph.id;
    } else if (incoming) {
      lane.edges = lane.edges.filter((e) => e.id !== incoming.id);
    }
  }

  // Delete removed nodes
  for (const id of removedIds) {
    delete lane.nodes[id];
  }

  // Clean up edges connected to removed nodes; if a decision lost a loop target, restore placeholder
  const survivingEdges = [];
  for (const e of lane.edges) {
    if (removedIds.has(e.from)) continue;
    if (removedIds.has(e.to)) {
      const fromNode = lane.nodes[e.from];
      if (e.kind === 'loop' && fromNode?.type === NODE_TYPES.DECISION && (e.port === 'yes' || e.port === 'no')) {
        const ph = createPlaceholderNode(e.port);
        lane.nodes[ph.id] = ph;
        survivingEdges.push({
          ...e,
          to: ph.id,
          kind: 'flow',
          label: e.port === 'yes' ? 'Yes' : 'No',
        });
      }
      continue;
    }
    survivingEdges.push(e);
  }
  lane.edges = survivingEdges;

  cleanupOrphanedSubroutines(next);
  next.metadata.updatedAt = new Date().toISOString();
  return { project: next, focusNodeId };
}

/**
 * Reorders a linear node up or down relative to its immediate linear neighbor.
 */
export function reorderLinearNode(project, nodeId, direction) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, nodeId);
  if (!lane) return project;

  const isMovable = (n) =>
    n &&
    n.type !== NODE_TYPES.START &&
    n.type !== NODE_TYPES.END &&
    n.type !== NODE_TYPES.DECISION &&
    n.type !== NODE_TYPES.PLACEHOLDER;

  const node = lane.nodes[nodeId];
  if (!isMovable(node)) return project;

  if (direction === 'up') {
    const inc = getIncomingFlowEdge(lane, nodeId);
    if (!inc) return project;
    const parent = lane.nodes[inc.from];
    if (!isMovable(parent)) return project;
    const grandInc = getIncomingFlowEdge(lane, parent.id);
    if (!grandInc) return project;
    const childEdge = getChildFlowEdge(lane, nodeId, 'out');
    const loopOut = lane.edges.find((e) => e.kind === 'loop' && e.from === nodeId);

    // Swap parent and node: grand -> node -> parent -> child
    grandInc.to = nodeId;
    inc.from = nodeId;
    inc.to = parent.id;
    inc.port = 'out';
    if (childEdge) {
      childEdge.from = parent.id;
    } else if (loopOut) {
      loopOut.from = parent.id;
    }
  } else if (direction === 'down') {
    const childEdge = getChildFlowEdge(lane, nodeId, 'out');
    if (!childEdge) return project;
    const child = lane.nodes[childEdge.to];
    if (!isMovable(child)) return project;
    return reorderLinearNode(project, child.id, 'up');
  }

  next.metadata.updatedAt = new Date().toISOString();
  return next;
}

/**
 * Flips left/right display order of Yes and No branches on a Decision node.
 */
export function swapDecisionBranches(project, decisionNodeId) {
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, decisionNodeId);
  if (!lane) return project;
  const node = lane.nodes[decisionNodeId];
  if (!node || node.type !== NODE_TYPES.DECISION) return project;

  const current = node.branchOrder || ['yes', 'no'];
  node.branchOrder = [current[1], current[0]];
  next.metadata.updatedAt = new Date().toISOString();
  return next;
}

/**
 * Converts a Decision node into a vertical match/case chain of `caseCount` sequential Decisions:
 * - Each case's `Yes` branch exits horizontally to the right
 * - Each case's `No` branch flows straight down into the next case Decision
 * - The final case's `No` branch is labeled `Default` and continues into whatever further flow existed
 */
export function convertDecisionToMatchCase(project, decisionNodeId, caseCount = 3) {
  const count = Math.max(1, Math.min(20, Math.floor(Number(caseCount) || 1)));
  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, decisionNodeId);
  if (!lane) return { project, error: 'Node not found' };

  const firstDecision = lane.nodes[decisionNodeId];
  if (!firstDecision || firstDecision.type !== NODE_TYPES.DECISION) {
    return { project, error: 'Select a Decision node to create a Match / Case chain' };
  }

  // Configure head decision as case 1
  firstDecision.layoutMode = 'case';
  firstDecision.branchOrder = ['yes', 'no'];
  if (!firstDecision.label || firstDecision.label.trim() === 'Condition?') {
    firstDecision.label = 'Case 1?';
  }

  // Ensure head decision has a clean Yes branch (preserve existing real branch if present)
  let firstYesEdge = getOutgoingEdgeByPort(lane, decisionNodeId, 'yes');
  if (firstYesEdge && firstYesEdge.kind === 'flow') {
    const yesTarget = lane.nodes[firstYesEdge.to];
    if (yesTarget && yesTarget.type === NODE_TYPES.PLACEHOLDER) {
      yesTarget.label = 'Add Case 1 step';
    }
    firstYesEdge.label = 'Yes';
  } else if (!firstYesEdge) {
    const yesPh = createPlaceholderNode('yes');
    yesPh.label = 'Add Case 1 step';
    lane.nodes[yesPh.id] = yesPh;
    lane.edges.push({
      id: generateId('e'),
      from: decisionNodeId,
      to: yesPh.id,
      port: 'yes',
      kind: 'flow',
      label: 'Yes',
    });
  }

  // Capture whatever was previously downstream of the No branch to become the final Default branch
  const existingNoEdge = getOutgoingEdgeByPort(lane, decisionNodeId, 'no');
  let defaultTargetId = null;
  let defaultEdgeKind = 'flow';

  if (existingNoEdge) {
    const noTarget = lane.nodes[existingNoEdge.to];
    if (existingNoEdge.kind === 'flow' && noTarget && noTarget.type === NODE_TYPES.PLACEHOLDER) {
      // Reuse placeholder as the Default slot at the end of the chain
      noTarget.label = 'Add Default step';
      defaultTargetId = noTarget.id;
      defaultEdgeKind = 'flow';
    } else {
      defaultTargetId = existingNoEdge.to;
      defaultEdgeKind = existingNoEdge.kind;
    }
    // Remove old No edge from head decision; we'll re-wire it cleanly below
    lane.edges = lane.edges.filter((e) => e.id !== existingNoEdge.id);
  } else {
    const defPh = createPlaceholderNode('no');
    defPh.label = 'Add Default step';
    lane.nodes[defPh.id] = defPh;
    defaultTargetId = defPh.id;
    defaultEdgeKind = 'flow';
  }

  // Build Cases 2..count vertically down the No spine
  let prevId = decisionNodeId;
  const createdIds = [decisionNodeId];

  for (let i = 2; i <= count; i++) {
    const caseId = generateId('n');
    const yesPh = createPlaceholderNode('yes');
    yesPh.label = `Add Case ${i} step`;

    lane.nodes[caseId] = {
      id: caseId,
      type: NODE_TYPES.DECISION,
      label: `Case ${i}?`,
      layoutMode: 'case',
      branchOrder: ['yes', 'no'],
    };
    lane.nodes[yesPh.id] = yesPh;

    lane.edges.push(
      {
        id: generateId('e'),
        from: prevId,
        to: caseId,
        port: 'no',
        kind: 'flow',
        label: 'No',
      },
      {
        id: generateId('e'),
        from: caseId,
        to: yesPh.id,
        port: 'yes',
        kind: 'flow',
        label: 'Yes',
      }
    );

    createdIds.push(caseId);
    prevId = caseId;
  }

  // Connect final case's No branch to the Default continuation
  lane.edges.push({
    id: generateId('e'),
    from: prevId,
    to: defaultTargetId,
    port: 'no',
    kind: defaultEdgeKind,
    label: 'Default',
  });

  next.metadata.updatedAt = new Date().toISOString();
  return {
    project: next,
    focusNodeId: decisionNodeId,
    createdIds,
    caseCount: count,
  };
}

/**
 * Inspects a case-mode Decision chain and returns { headId, tailId, chainIds, count }.
 */
export function getMatchCaseChainInfo(project, decisionNodeId) {
  const lane = findLaneByNodeId(project, decisionNodeId);
  if (!lane) return null;
  const startNode = lane.nodes[decisionNodeId];
  if (!startNode || startNode.type !== NODE_TYPES.DECISION || startNode.layoutMode !== 'case') {
    return null;
  }

  // Walk upward to the head of the match/case chain
  let headId = decisionNodeId;
  const seenUp = new Set([headId]);
  while (true) {
    const inc = getIncomingFlowEdge(lane, headId);
    if (!inc || inc.port !== 'no') break;
    const parent = lane.nodes[inc.from];
    if (!parent || parent.type !== NODE_TYPES.DECISION || parent.layoutMode !== 'case' || seenUp.has(parent.id)) {
      break;
    }
    seenUp.add(parent.id);
    headId = parent.id;
  }

  // Walk downward along `no` flow edges to collect all cases in order
  const chainIds = [headId];
  const seenDown = new Set([headId]);
  let cursor = headId;
  while (true) {
    const noEdge = getOutgoingEdgeByPort(lane, cursor, 'no');
    if (!noEdge || noEdge.kind !== 'flow') break;
    const child = lane.nodes[noEdge.to];
    if (!child || child.type !== NODE_TYPES.DECISION || child.layoutMode !== 'case' || seenDown.has(child.id)) {
      break;
    }
    seenDown.add(child.id);
    chainIds.push(child.id);
    cursor = child.id;
  }

  return {
    headId,
    tailId: chainIds[chainIds.length - 1],
    chainIds,
    count: chainIds.length,
  };
}

/**
 * Appends `additionalCount` new cases to the end of an existing match/case chain (right before `Default`),
 * preserving all existing cases and the downstream `Default` flow intact.
 */
export function appendCasesToMatchCase(project, decisionNodeId, additionalCount = 1) {
  const addCount = Math.max(1, Math.min(20, Math.floor(Number(additionalCount) || 1)));
  const info = getMatchCaseChainInfo(project, decisionNodeId);
  if (!info) {
    return { project, error: 'Node is not part of a Match / Case chain' };
  }

  const next = cloneProject(project);
  const lane = findLaneByNodeId(next, info.tailId);
  if (!lane) return { project, error: 'Lane not found' };

  const existingNoEdge = getOutgoingEdgeByPort(lane, info.tailId, 'no');
  let defaultTargetId = null;
  let defaultEdgeKind = 'flow';
  let defaultLabel = 'Default';

  if (existingNoEdge) {
    defaultTargetId = existingNoEdge.to;
    defaultEdgeKind = existingNoEdge.kind;
    defaultLabel = existingNoEdge.label || 'Default';
    lane.edges = lane.edges.filter((e) => e.id !== existingNoEdge.id);
  } else {
    const defPh = createPlaceholderNode('no');
    defPh.label = 'Add Default step';
    lane.nodes[defPh.id] = defPh;
    defaultTargetId = defPh.id;
    defaultEdgeKind = 'flow';
  }

  let prevId = info.tailId;
  const addedIds = [];

  for (let i = 1; i <= addCount; i++) {
    const caseNum = info.count + i;
    const caseId = generateId('n');
    const yesPh = createPlaceholderNode('yes');
    yesPh.label = `Add Case ${caseNum} step`;

    lane.nodes[caseId] = {
      id: caseId,
      type: NODE_TYPES.DECISION,
      label: `Case ${caseNum}?`,
      layoutMode: 'case',
      branchOrder: ['yes', 'no'],
    };
    lane.nodes[yesPh.id] = yesPh;

    lane.edges.push(
      {
        id: generateId('e'),
        from: prevId,
        to: caseId,
        port: 'no',
        kind: 'flow',
        label: 'No',
      },
      {
        id: generateId('e'),
        from: caseId,
        to: yesPh.id,
        port: 'yes',
        kind: 'flow',
        label: 'Yes',
      }
    );

    addedIds.push(caseId);
    prevId = caseId;
  }

  lane.edges.push({
    id: generateId('e'),
    from: prevId,
    to: defaultTargetId,
    port: 'no',
    kind: defaultEdgeKind,
    label: defaultLabel,
  });

  next.metadata.updatedAt = new Date().toISOString();
  return {
    project: next,
    focusNodeId: addedIds[0],
    addedIds,
    addedCount: addCount,
    totalCases: info.count + addCount,
  };
}

export function updateProjectTitle(project, title) {
  const next = cloneProject(project);
  next.metadata.title = (title || '').trim() || 'Untitled Flow';
  next.metadata.updatedAt = new Date().toISOString();
  return next;
}

export function serializeFlowProject(project) {
  const clean = cloneProject(project);
  clean.format = 'flowgo';
  clean.version = '1.0.0';
  return JSON.stringify(clean, null, 2);
}

export function parseFlowProject(rawText) {
  let data;
  try {
    data = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid .flow JSON: ${err.message}`);
  }

  if (!data || typeof data !== 'object') {
    throw new Error('Invalid .flow file: expected a JSON object.');
  }
  if (data.format && data.format !== 'flowgo') {
    throw new Error(`Unsupported file format "${data.format}". Expected "flowgo".`);
  }
  if (!data.main || !data.main.rootId || !data.main.nodes || !data.main.nodes[data.main.rootId]) {
    throw new Error('Invalid .flow file: missing main flow root node.');
  }

  const normalized = {
    format: 'flowgo',
    version: data.version || '1.0.0',
    metadata: {
      title: data.metadata?.title || 'Untitled Flow',
      createdAt: data.metadata?.createdAt || new Date().toISOString(),
      updatedAt: data.metadata?.updatedAt || new Date().toISOString(),
    },
    layout: {
      ...DEFAULT_LAYOUT_SETTINGS,
      ...(data.layout || {}),
    },
    main: {
      id: 'main',
      title: data.main.title || 'Main Flow',
      rootId: data.main.rootId,
      nodes: data.main.nodes,
      edges: Array.isArray(data.main.edges) ? data.main.edges : [],
    },
    subroutines: Array.isArray(data.subroutines)
      ? data.subroutines
          .filter((s) => s && s.id && s.rootId && s.nodes && s.nodes[s.rootId])
          .map((s) => ({
            id: s.id,
            name: s.name || 'Subroutine',
            callerNodeIds: Array.isArray(s.callerNodeIds) ? s.callerNodeIds : [],
            rootId: s.rootId,
            nodes: s.nodes,
            edges: Array.isArray(s.edges) ? s.edges : [],
          }))
      : [],
  };

  syncSubroutineCallerIds(normalized);
  return normalized;
}

/**
 * Simple immutable Undo / Redo history manager.
 */
export class HistoryManager {
  constructor(initialState, maxEntries = 100) {
    this.past = [];
    this.present = cloneProject(initialState);
    this.future = [];
    this.maxEntries = maxEntries;
  }

  commit(nextState) {
    this.past.push(this.present);
    if (this.past.length > this.maxEntries) {
      this.past.shift();
    }
    this.present = cloneProject(nextState);
    this.future = [];
    return this.present;
  }

  reset(newState) {
    this.past = [];
    this.present = cloneProject(newState);
    this.future = [];
    return this.present;
  }

  canUndo() {
    return this.past.length > 0;
  }

  canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.canUndo()) return null;
    this.future.unshift(this.present);
    this.present = this.past.pop();
    return this.present;
  }

  redo() {
    if (!this.canRedo()) return null;
    this.past.push(this.present);
    this.present = this.future.shift();
    return this.present;
  }
}
