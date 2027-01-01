import { NODE_TYPES, QUICK_ADD_ITEMS } from './constants.js';
import { exportLanesToZip, exportLayoutToPng } from './exporter.js';
import { computeLayout } from './layout.js';
import {
  HistoryManager,
  addNode,
  appendCasesToMatchCase,
  connectLoopEdge,
  convertDecisionToMatchCase,
  createNewProject,
  deleteLoopEdge,
  deleteNode,
  extractSubroutineNameFromStart,
  findLaneById,
  findLaneByNodeId,
  getEligibleLoopTargets,
  getIncomingFlowEdge,
  getMatchCaseChainInfo,
  getNode,
  getOutgoingEdgeByPort,
  getOutgoingEdges,
  getSubroutineCallers,
  parseFlowProject,
  reorderLinearNode,
  serializeFlowProject,
  swapDecisionBranches,
  updateNodeLabel,
  updateProjectTitle,
} from './model.js';
import { getCanvasDefsMarkup, renderSceneMarkup } from './renderer.js';

// ============================================================================
// DOM References
// ============================================================================
const dom = {
  titleInput: document.getElementById('project-title'),
  fileBadge: document.getElementById('file-badge'),
  btnNew: document.getElementById('btn-new'),
  btnOpen: document.getElementById('btn-open'),
  btnSave: document.getElementById('btn-save'),
  btnExportPng: document.getElementById('btn-export-png'),
  exportPopover: document.getElementById('export-popover'),
  exportTransparent: document.getElementById('export-transparent'),
  exportSeparateZip: document.getElementById('export-separate-zip'),
  exportDimsPreview: document.getElementById('export-dims-preview'),
  btnConfirmExport: document.getElementById('btn-confirm-export'),
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  btnZoomFit: document.getElementById('btn-zoom-fit'),
  zoomReadout: document.getElementById('zoom-readout'),

  viewport: document.getElementById('canvas-viewport'),
  dotGrid: document.getElementById('dot-grid-layer'),
  svg: document.getElementById('flow-svg'),
  svgDefsHost: document.getElementById('svg-defs-host'),
  svgTransformGroup: document.getElementById('viewport-transform'),

  inlineWrap: document.getElementById('inline-editor-wrap'),
  inlineInput: document.getElementById('inline-editor-input'),

  quickAddPopup: document.getElementById('quick-add-popup'),
  quickAddBranchBar: document.getElementById('quick-add-branch-bar'),
  quickAddTitle: document.getElementById('quick-add-title'),
  quickAddList: document.getElementById('quick-add-list'),

  casePromptPopup: document.getElementById('case-prompt-popup'),
  casePromptTitle: document.getElementById('case-prompt-title'),
  casePromptLabel: document.getElementById('case-prompt-label'),
  casePromptHint: document.getElementById('case-prompt-hint'),
  casePromptForm: document.getElementById('case-prompt-form'),
  caseCountInput: document.getElementById('case-count-input'),
  caseSubmitBtn: document.getElementById('case-submit-btn'),

  dropOverlay: document.getElementById('drop-overlay'),
  toast: document.getElementById('toast'),
  browserFileInput: document.getElementById('browser-file-input'),
};

// ============================================================================
// Application State
// ============================================================================
const initialProject = createNewProject('Untitled Flow');
const history = new HistoryManager(initialProject);

const state = {
  project: history.present,
  layout: null,
  selectedNodeId: initialProject.main.rootId,
  selectedEdgeId: null,
  highlightedLaneId: null,
  currentFilePath: null,
  isDirty: false,

  // Viewport transform
  view: { x: 0, y: 0, scale: 1 },
  animFrame: null,
  isPanning: false,
  panStart: { x: 0, y: 0, viewX: 0, viewY: 0 },

  // Quick-add / loop popup
  popup: {
    open: false,
    mode: 'add', // 'add' | 'loop'
    anchorNodeId: null,
    branchPort: 'yes',
    activeIndex: 0,
    loopTargets: [],
  },

  // Inline label editor
  editor: {
    open: false,
    nodeId: null,
    originalLabel: '',
    ignoreTriggerKey: null,
    openedAt: 0,
  },

  // Match / Case chain prompt
  casePrompt: {
    open: false,
    mode: 'convert', // 'convert' | 'append'
    decisionNodeId: null,
    openedAt: 0,
  },

  // Export popover options
  exportScale: 2,
  exportTransparent: false,
  exportSeparateZip: false,

  toastTimer: null,
};

// ============================================================================
// SVG Shape Icons for Quick-Add Menu
// ============================================================================
const MENU_ICONS = {
  process: `<svg width="20" height="14" viewBox="0 0 20 14" fill="none"><rect x="1" y="1" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.4"/></svg>`,
  decision: `<svg width="20" height="16" viewBox="0 0 20 16" fill="none"><polygon points="10,1 19,8 10,15 1,8" stroke="currentColor" stroke-width="1.4"/></svg>`,
  io: `<svg width="20" height="14" viewBox="0 0 20 14" fill="none"><polygon points="4.5,1 19,1 15.5,13 1,13" stroke="currentColor" stroke-width="1.4"/></svg>`,
  subroutine: `<svg width="20" height="14" viewBox="0 0 20 14" fill="none"><rect x="1" y="1" width="18" height="12" rx="1.5" stroke="currentColor" stroke-width="1.4"/><line x1="4.5" y1="1.5" x2="4.5" y2="12.5" stroke="#806844" stroke-width="1.3"/><line x1="15.5" y1="1.5" x2="15.5" y2="12.5" stroke="#806844" stroke-width="1.3"/></svg>`,
  end: `<svg width="20" height="14" viewBox="0 0 20 14" fill="none"><rect x="1" y="1" width="18" height="12" rx="6" stroke="currentColor" stroke-width="1.4"/></svg>`,
  loop: `<svg width="20" height="16" viewBox="0 0 20 16" fill="none"><path d="M15 12H5.5C3.5 12 2.5 10.8 2.5 9V7C2.5 5.2 3.5 4 5.5 4H14.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M12.5 1.8L15.2 4L12.5 6.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

// ============================================================================
// Toast & Status Helpers
// ============================================================================
function showToast(message, { gold = false, duration = 2200 } = {}) {
  dom.toast.textContent = message;
  dom.toast.classList.toggle('is-gold', gold);
  dom.toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
  }, duration);
}

function updateWindowTitleAndBadge() {
  const title = state.project.metadata?.title || 'Untitled Flow';
  if (document.activeElement !== dom.titleInput) {
    dom.titleInput.value = title;
  }
  const suffix = state.isDirty ? ' •' : '';
  dom.fileBadge.textContent = state.currentFilePath
    ? `${state.currentFilePath.split(/[\\/]/).pop()}${suffix}`
    : `.flow${suffix}`;
  dom.fileBadge.classList.toggle('is-dirty', state.isDirty);

  document.title = `${title}${suffix} — Flowgo`;
  if (window.flowgoAPI?.setWindowTitle) {
    window.flowgoAPI.setWindowTitle(`${title}${suffix}`);
  }
}

function updateHistoryButtons() {
  dom.btnUndo.disabled = !history.canUndo();
  dom.btnRedo.disabled = !history.canRedo();
}

// ============================================================================
// Core Render & Viewport Transform
// ============================================================================
function applyViewportTransform() {
  const { x, y, scale } = state.view;
  dom.svgTransformGroup.setAttribute('transform', `translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(4)})`);

  const gridStep = Math.max(8, 24 * scale);
  dom.dotGrid.style.backgroundSize = `${gridStep.toFixed(2)}px ${gridStep.toFixed(2)}px`;
  dom.dotGrid.style.backgroundPosition = `${(x % gridStep).toFixed(2)}px ${(y % gridStep).toFixed(2)}px`;

  dom.zoomReadout.textContent = `${Math.round(scale * 100)}%`;

  if (state.popup.open) {
    positionQuickAddPopup();
  }
  if (state.casePrompt.open) {
    positionCasePrompt();
  }
  if (state.editor.open) {
    positionInlineEditor();
  }
}

function animateViewTo(targetX, targetY, targetScale, duration = 200) {
  if (state.animFrame) {
    cancelAnimationFrame(state.animFrame);
    state.animFrame = null;
  }

  const startX = state.view.x;
  const startY = state.view.y;
  const startScale = state.view.scale;
  const startTime = performance.now();

  function tick(now) {
    const t = Math.min(1, (now - startTime) / duration);
    // Ease out cubic
    const ease = 1 - Math.pow(1 - t, 3);
    state.view.x = startX + (targetX - startX) * ease;
    state.view.y = startY + (targetY - startY) * ease;
    state.view.scale = startScale + (targetScale - startScale) * ease;
    applyViewportTransform();

    if (t < 1) {
      state.animFrame = requestAnimationFrame(tick);
    } else {
      state.animFrame = null;
    }
  }

  if (duration <= 0) {
    state.view.x = targetX;
    state.view.y = targetY;
    state.view.scale = targetScale;
    applyViewportTransform();
  } else {
    state.animFrame = requestAnimationFrame(tick);
  }
}

function worldToScreen(wx, wy) {
  return {
    x: wx * state.view.scale + state.view.x,
    y: wy * state.view.scale + state.view.y,
  };
}

function zoomToFit(animate = true) {
  if (!state.layout) return;
  const rect = dom.viewport.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  // Compute tight bounding box of active diagram content
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (state.layout.lanes.length > 1) {
    for (const lane of state.layout.lanes) {
      minX = Math.min(minX, lane.frame.left);
      minY = Math.min(minY, lane.frame.top);
      maxX = Math.max(maxX, lane.frame.right);
      maxY = Math.max(maxY, lane.frame.bottom);
    }
  } else {
    for (const n of state.layout.nodes) {
      minX = Math.min(minX, n.left);
      minY = Math.min(minY, n.top);
      maxX = Math.max(maxX, n.right);
      maxY = Math.max(maxY, n.bottom);
    }
    for (const e of state.layout.edges) {
      for (const p of e.points) {
        minX = Math.min(minX, p.x - 24);
        minY = Math.min(minY, p.y - 24);
        maxX = Math.max(maxX, p.x + 24);
        maxY = Math.max(maxY, p.y + 24);
      }
    }
  }

  if (!Number.isFinite(minX)) return;

  const contentW = Math.max(240, maxX - minX);
  const contentH = Math.max(120, maxY - minY);
  const padX = 84;
  const padY = 84;

  const fitScale = Math.min(
    (rect.width - padX * 2) / contentW,
    (rect.height - padY * 2) / contentH,
    1.15
  );
  const clampedScale = Math.max(0.22, Math.min(1.05, fitScale));

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  // For single-node Start state, position cleanly slightly above vertical center
  const singleNodeBias = state.layout.nodes.length <= 2 ? -rect.height * 0.14 : 0;

  const targetX = rect.width / 2 - cx * clampedScale;
  const targetY = rect.height / 2 + singleNodeBias - cy * clampedScale;

  animateViewTo(targetX, targetY, clampedScale, animate ? 220 : 0);
}

function ensureNodeVisible(nodeId, { center = false, animate = true } = {}) {
  const nl = state.layout?.nodeMap.get(nodeId);
  if (!nl) return;

  const rect = dom.viewport.getBoundingClientRect();
  const s = state.view.scale;
  const screen = worldToScreen(nl.cx, nl.cy);
  const marginX = 140;
  const marginY = 110;

  if (center) {
    const targetX = rect.width / 2 - nl.cx * s;
    const targetY = rect.height / 2 - nl.cy * s;
    animateViewTo(targetX, targetY, s, animate ? 220 : 0);
    return;
  }

  let dx = 0;
  let dy = 0;
  if (screen.x < marginX) dx = marginX - screen.x;
  else if (screen.x > rect.width - marginX) dx = rect.width - marginX - screen.x;

  if (screen.y < marginY) dy = marginY - screen.y;
  else if (screen.y > rect.height - marginY) dy = rect.height - marginY - screen.y;

  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
    animateViewTo(state.view.x + dx, state.view.y + dy, s, animate ? 180 : 0);
  }
}

function ensureLaneVisible(laneId) {
  const laneLayout = state.layout?.lanes.find((l) => l.id === laneId);
  if (!laneLayout) return;

  const rect = dom.viewport.getBoundingClientRect();
  const s = state.view.scale;
  const leftScreen = worldToScreen(laneLayout.frame.left, laneLayout.frame.top);
  const rightScreen = worldToScreen(laneLayout.frame.right, laneLayout.frame.bottom);

  const isOffScreen =
    rightScreen.x > rect.width - 36 ||
    leftScreen.x < 36 ||
    leftScreen.y < 24 ||
    rightScreen.y > rect.height - 24;

  if (!isOffScreen) return;

  const laneCx = (laneLayout.frame.left + laneLayout.frame.right) / 2;
  const laneTop = laneLayout.frame.top;

  // Pan smoothly to show the lane prominently while keeping orientation clear
  const targetX = rect.width * 0.56 - laneCx * s;
  const targetY = Math.min(state.view.y, 48 - laneTop * s);
  animateViewTo(targetX, Math.max(targetY, rect.height * 0.12 - laneTop * s), s, 260);
}

function recomputeAndRender({ keepSelectionValid = true } = {}) {
  state.layout = computeLayout(state.project);

  if (keepSelectionValid && state.selectedNodeId && !state.layout.nodeMap.has(state.selectedNodeId)) {
    state.selectedNodeId = state.project.main.rootId;
  }

  // Highlight linked subroutine lane if a Subroutine call node is selected,
  // or highlight the current subroutine lane if a node inside a subroutine is selected.
  state.highlightedLaneId = null;
  if (state.selectedNodeId) {
    const selectedNode = getNode(state.project, state.selectedNodeId);
    const lane = findLaneByNodeId(state.project, state.selectedNodeId);
    if (selectedNode?.type === NODE_TYPES.SUBROUTINE && selectedNode.subroutineId) {
      state.highlightedLaneId = selectedNode.subroutineId;
    } else if (lane && lane.id !== 'main') {
      state.highlightedLaneId = lane.id;
    }
  }

  const loopTargetIds =
    state.popup.open && state.popup.mode === 'loop'
      ? new Set(state.popup.loopTargets.map((t) => t.id))
      : null;

  dom.svgTransformGroup.innerHTML = renderSceneMarkup(state.layout, {
    selectedNodeId: state.selectedNodeId,
    selectedEdgeId: state.selectedEdgeId,
    highlightedLaneId: state.highlightedLaneId,
    loopTargetIds,
    isEditing: state.editor.open,
    isPopupOpen: state.popup.open,
  });

  applyViewportTransform();
  updateHistoryButtons();
  updateWindowTitleAndBadge();
  updateExportDimsPreview();
}

function commitProjectChange(nextProject, { focusNodeId = null, ensureVisible = true } = {}) {
  state.project = history.commit(nextProject);
  state.isDirty = true;
  state.selectedEdgeId = null;
  if (focusNodeId) {
    state.selectedNodeId = focusNodeId;
  }
  recomputeAndRender();
  if (ensureVisible && state.selectedNodeId) {
    ensureNodeVisible(state.selectedNodeId);
  }
}

// ============================================================================
// Selection & Subroutine Navigation
// ============================================================================
function selectNode(nodeId, { panIfSubroutine = false, center = false } = {}) {
  if (!state.layout?.nodeMap.has(nodeId)) return;
  state.selectedNodeId = nodeId;
  state.selectedEdgeId = null;
  recomputeAndRender();

  const node = getNode(state.project, nodeId);
  if (center) {
    ensureNodeVisible(nodeId, { center: true });
  } else if (panIfSubroutine && node?.type === NODE_TYPES.SUBROUTINE && node.subroutineId) {
    ensureLaneVisible(node.subroutineId);
  } else {
    ensureNodeVisible(nodeId);
  }
}

function jumpSubroutineOrCaller() {
  if (!state.selectedNodeId) return;
  const node = getNode(state.project, state.selectedNodeId);
  const lane = findLaneByNodeId(state.project, state.selectedNodeId);
  if (!node || !lane) return;

  // From Subroutine call block -> jump to its side-by-side Subroutine lane
  if (node.type === NODE_TYPES.SUBROUTINE && node.subroutineId) {
    const subLane = findLaneById(state.project, node.subroutineId);
    if (subLane) {
      closeQuickAdd();
      selectNode(subLane.rootId, { center: true });
      showToast(`Jumped to Subroutine: ${subLane.name}`, { gold: true });
    }
    return;
  }

  // From inside a Subroutine lane -> jump back to caller block in Main flow
  if (lane.id !== 'main') {
    const callers = getSubroutineCallers(state.project, lane.id);
    if (callers.length > 0) {
      closeQuickAdd();
      selectNode(callers[0].nodeId, { center: true });
      showToast('Returned to Caller node');
    }
  }
}

// ============================================================================
// Keyboard Arrow Navigation
// ============================================================================
function navigateByArrow(direction) {
  if (!state.selectedNodeId || !state.layout) return;
  const currentLayout = state.layout.nodeMap.get(state.selectedNodeId);
  const lane = findLaneByNodeId(state.project, state.selectedNodeId);
  if (!currentLayout || !lane) return;

  const node = currentLayout.node;

  if (direction === 'up') {
    const inc = getIncomingFlowEdge(lane, node.id);
    if (inc) {
      selectNode(inc.from);
    }
    return;
  }

  if (direction === 'down') {
    const outFlows = getOutgoingEdges(lane, node.id, 'flow');
    if (outFlows.length > 0) {
      if (node.type === NODE_TYPES.DECISION) {
        if (node.layoutMode === 'case') {
          const downEdge = outFlows.find((e) => e.port === 'no') || outFlows[0];
          selectNode(downEdge.to);
        } else {
          const order = node.branchOrder || ['yes', 'no'];
          const first = outFlows.find((e) => e.port === order[0]) || outFlows[0];
          selectNode(first.to);
        }
      } else {
        selectNode(outFlows[0].to);
      }
      return;
    }
    // Follow loop edge if leaf has a loop
    const outLoops = getOutgoingEdges(lane, node.id, 'loop');
    if (outLoops.length > 0) {
      selectNode(outLoops[0].to);
    }
    return;
  }

  if (direction === 'left' || direction === 'right') {
    // If on a Decision node, ArrowLeft/Right moves to its horizontal branch(es)
    if (node.type === NODE_TYPES.DECISION) {
      if (node.layoutMode === 'case') {
        if (direction === 'right') {
          const yesEdge = getOutgoingEdgeByPort(lane, node.id, 'yes');
          if (yesEdge) {
            selectNode(yesEdge.to);
            return;
          }
        }
      } else {
        const order = node.branchOrder || ['yes', 'no'];
        const targetPort = direction === 'left' ? order[0] : order[1];
        const edge = getOutgoingEdgeByPort(lane, node.id, targetPort);
        if (edge) {
          selectNode(edge.to);
          return;
        }
      }
    }

    // Spatial nearest neighbor to the left or right (handles sibling branches & side-by-side lanes!)
    const candidates = state.layout.nodes.filter((other) => {
      if (other.id === currentLayout.id) return false;
      return direction === 'right'
        ? other.cx > currentLayout.cx + 20
        : other.cx < currentLayout.cx - 20;
    });

    if (candidates.length === 0) return;

    // Prefer same-lane siblings first if close vertically, otherwise hop cleanly to adjacent lane
    candidates.sort((a, b) => {
      const sameLaneA = a.laneId === currentLayout.laneId ? 0 : 1;
      const sameLaneB = b.laneId === currentLayout.laneId ? 0 : 1;
      const scoreA =
        Math.abs(a.cx - currentLayout.cx) +
        Math.abs(a.cy - currentLayout.cy) * 2.2 +
        sameLaneA * 120;
      const scoreB =
        Math.abs(b.cx - currentLayout.cx) +
        Math.abs(b.cy - currentLayout.cy) * 2.2 +
        sameLaneB * 120;
      return scoreA - scoreB;
    });

    selectNode(candidates[0].id);
  }
}

// ============================================================================
// Quick-Add & Loop-Target Popup
// ============================================================================
function getQuickAddOptionsForAnchor(anchorNodeId) {
  const lane = findLaneByNodeId(state.project, anchorNodeId);
  const node = lane?.nodes[anchorNodeId];
  if (!lane || !node) return [];

  const isSubLane = lane.id !== 'main';
  const hasForwardOut =
    node.type === NODE_TYPES.DECISION
      ? (() => {
          const e = getOutgoingEdgeByPort(lane, anchorNodeId, state.popup.branchPort);
          return e && e.kind === 'flow' && lane.nodes[e.to]?.type !== NODE_TYPES.PLACEHOLDER;
        })()
      : node.type === NODE_TYPES.PLACEHOLDER
        ? false
        : Boolean(getOutgoingEdgeByPort(lane, anchorNodeId, 'out')?.kind === 'flow');

  const loopTargets = getEligibleLoopTargets(state.project, anchorNodeId);

  return QUICK_ADD_ITEMS.map((item) => {
    let disabled = false;
    let subtitle = item.subtitle;

    if (item.type === NODE_TYPES.END) {
      if (isSubLane) {
        subtitle = 'Return from subroutine';
      }
      if (hasForwardOut) {
        disabled = true;
        subtitle = 'Only available at branch end';
      }
    } else if (item.type === 'loop') {
      if (hasForwardOut) {
        disabled = true;
        subtitle = 'Select a leaf or empty branch';
      } else if (loopTargets.length === 0) {
        disabled = true;
        subtitle = 'Add at least one upstream node first';
      }
    } else if (hasForwardOut) {
      subtitle = `Insert inline · ${item.subtitle}`;
    }

    return {
      ...item,
      label: item.type === NODE_TYPES.END && isSubLane ? 'Return' : item.label,
      subtitle,
      disabled,
    };
  });
}

function positionQuickAddPopup() {
  if (!state.popup.open || !state.popup.anchorNodeId) return;
  const nl = state.layout?.nodeMap.get(state.popup.anchorNodeId);
  if (!nl) return;

  const rect = dom.viewport.getBoundingClientRect();
  const popupRect = dom.quickAddPopup.getBoundingClientRect();
  const popW = popupRect.width || 256;
  const popH = popupRect.height || 290;

  const anchorRight = worldToScreen(nl.right, nl.cy);
  const anchorLeft = worldToScreen(nl.left, nl.cy);

  let left = anchorRight.x + 16;
  if (left + popW > rect.width - 14) {
    left = anchorLeft.x - popW - 16;
  }
  left = Math.max(14, Math.min(rect.width - popW - 14, left));

  let top = anchorRight.y - Math.min(90, popH / 2);
  top = Math.max(14, Math.min(rect.height - popH - 44, top));

  dom.quickAddPopup.style.left = `${Math.round(left)}px`;
  dom.quickAddPopup.style.top = `${Math.round(top)}px`;
}

function renderQuickAddPopup() {
  const { open, mode, anchorNodeId, branchPort, activeIndex, loopTargets } = state.popup;
  if (!open || !anchorNodeId) {
    dom.quickAddPopup.classList.add('hidden');
    return;
  }

  const anchorNode = getNode(state.project, anchorNodeId);
  if (!anchorNode) {
    closeQuickAdd();
    return;
  }

  const isDecision = anchorNode.type === NODE_TYPES.DECISION;
  dom.quickAddBranchBar.classList.toggle('hidden', !isDecision || mode === 'loop');
  if (isDecision) {
    for (const btn of dom.quickAddBranchBar.querySelectorAll('.branch-tab')) {
      btn.classList.toggle('is-active', btn.dataset.branchPort === branchPort);
    }
  }

  if (mode === 'add') {
    const options = getQuickAddOptionsForAnchor(anchorNodeId);
    dom.quickAddTitle.textContent =
      anchorNode.type === NODE_TYPES.PLACEHOLDER
        ? `Fill ${anchorNode.branchPort === 'yes' ? 'Yes' : 'No'} Slot`
        : 'Add Block';

    dom.quickAddList.innerHTML = options
      .map((item, idx) => {
        const isGold = item.id === 'subroutine' || item.id === 'loop';
        return `
          <button type="button"
            class="quick-add-item ${idx === activeIndex ? 'is-active' : ''} ${item.disabled ? 'is-disabled' : ''}"
            data-qa-index="${idx}"
            ${item.disabled ? 'disabled' : ''}>
            <span class="qa-icon ${isGold ? 'is-gold' : ''}">${MENU_ICONS[item.id] || ''}</span>
            <span class="qa-body">
              <span class="qa-label">${escapeHtml(item.label)}</span>
              <span class="qa-sub">${escapeHtml(item.subtitle)}</span>
            </span>
            <span class="qa-kbd">${item.shortcut}</span>
          </button>
        `;
      })
      .join('');
  } else {
    dom.quickAddTitle.textContent = 'Connect Loop Target';
    if (loopTargets.length === 0) {
      dom.quickAddList.innerHTML = `<div class="qa-empty">No eligible upstream nodes in this lane.</div>`;
    } else {
      dom.quickAddList.innerHTML = loopTargets
        .map((t, idx) => {
          const typeIcon = MENU_ICONS[t.node.type] || MENU_ICONS.process;
          return `
            <button type="button"
              class="quick-add-item ${idx === activeIndex ? 'is-active' : ''}"
              data-loop-index="${idx}"
              data-target-id="${escapeHtml(t.id)}">
              <span class="qa-icon is-gold">${typeIcon}</span>
              <span class="qa-body">
                <span class="qa-label">${escapeHtml(t.node.label)}</span>
                <span class="qa-sub">${escapeHtml(t.node.type.toUpperCase())}</span>
              </span>
              <span class="qa-tag">${t.relation === 'upstream' ? 'UPSTREAM' : 'NODE'}</span>
            </button>
          `;
        })
        .join('');
    }
  }

  dom.quickAddPopup.classList.remove('hidden');
  positionQuickAddPopup();
}

function openQuickAdd(anchorNodeId) {
  const lane = findLaneByNodeId(state.project, anchorNodeId);
  const node = lane?.nodes[anchorNodeId];
  if (!lane || !node) return;

  if (node.type === NODE_TYPES.END) {
    showToast('End / Return terminates this branch', { gold: true });
    return;
  }

  closeExportPopover();
  closeCasePrompt();
  closeInlineEditor(false);

  // Pick default branch for Decision: prefer whichever branch is still an empty placeholder
  let defaultPort = 'yes';
  if (node.type === NODE_TYPES.DECISION) {
    const yesEdge = getOutgoingEdgeByPort(lane, anchorNodeId, 'yes');
    const noEdge = getOutgoingEdgeByPort(lane, anchorNodeId, 'no');
    const yesEmpty = yesEdge && lane.nodes[yesEdge.to]?.type === NODE_TYPES.PLACEHOLDER;
    const noEmpty = noEdge && lane.nodes[noEdge.to]?.type === NODE_TYPES.PLACEHOLDER;
    if (!yesEmpty && noEmpty) defaultPort = 'no';
  }

  state.popup = {
    open: true,
    mode: 'add',
    anchorNodeId,
    branchPort: defaultPort,
    activeIndex: 0,
    loopTargets: [],
  };

  recomputeAndRender();
  renderQuickAddPopup();
}

function closeQuickAdd() {
  if (!state.popup.open) return;
  state.popup.open = false;
  state.popup.mode = 'add';
  state.popup.loopTargets = [];
  dom.quickAddPopup.classList.add('hidden');
  recomputeAndRender();
}

function enterLoopTargetPicker() {
  const targets = getEligibleLoopTargets(state.project, state.popup.anchorNodeId);
  if (targets.length === 0) {
    showToast('No upstream nodes available to loop to', { gold: true });
    return;
  }
  state.popup.mode = 'loop';
  state.popup.loopTargets = targets;
  state.popup.activeIndex = 0;
  recomputeAndRender();
  renderQuickAddPopup();
}

function executeQuickAddChoice(index, triggerKey = null) {
  const options = getQuickAddOptionsForAnchor(state.popup.anchorNodeId);
  const choice = options[index];
  if (!choice || choice.disabled) return;

  if (choice.type === 'loop') {
    enterLoopTargetPicker();
    return;
  }

  const anchorId = state.popup.anchorNodeId;
  const branchPort = state.popup.branchPort;
  closeQuickAdd();

  const result = addNode(state.project, anchorId, choice.type, { port: branchPort });
  if (result.error || !result.createdNodeId) {
    showToast(result.error || 'Could not add block', { gold: true });
    return;
  }

  commitProjectChange(result.project, { focusNodeId: result.focusNodeId });

  if (result.createdSubroutineId) {
    showToast('Created side-by-side Subroutine lane · Press G to jump', { gold: true });
  }

  // Immediately auto-focus inline text editor so user types label + hits Enter to confirm
  openInlineEditor(result.createdNodeId, { selectAll: true, triggerKey });
}

function executeLoopTargetChoice(targetNodeId) {
  const anchorId = state.popup.anchorNodeId;
  const branchPort = state.popup.branchPort;
  closeQuickAdd();

  const res = connectLoopEdge(state.project, anchorId, targetNodeId, { port: branchPort });
  if (res.error) {
    showToast(res.error, { gold: true });
    return;
  }

  commitProjectChange(res.project, { focusNodeId: res.focusNodeId });
  showToast('Connected orthogonal loop', { gold: true });
  dom.viewport.focus();
}

// ============================================================================
// Match / Case Chain Prompt (Press C on a Decision)
// ============================================================================
function positionCasePrompt() {
  if (!state.casePrompt.open || !state.casePrompt.decisionNodeId) return;
  const nl = state.layout?.nodeMap.get(state.casePrompt.decisionNodeId);
  if (!nl) return;

  const rect = dom.viewport.getBoundingClientRect();
  const popRect = dom.casePromptPopup.getBoundingClientRect();
  const popW = popRect.width || 256;
  const popH = popRect.height || 140;

  const anchorRight = worldToScreen(nl.right, nl.cy);
  const anchorLeft = worldToScreen(nl.left, nl.cy);

  let left = anchorRight.x + 16;
  if (left + popW > rect.width - 14) {
    left = anchorLeft.x - popW - 16;
  }
  left = Math.max(14, Math.min(rect.width - popW - 14, left));

  let top = anchorRight.y - popH / 2;
  top = Math.max(14, Math.min(rect.height - popH - 44, top));

  dom.casePromptPopup.style.left = `${Math.round(left)}px`;
  dom.casePromptPopup.style.top = `${Math.round(top)}px`;
}

function openCasePrompt(decisionNodeId) {
  const node = getNode(state.project, decisionNodeId);
  if (!node || node.type !== NODE_TYPES.DECISION) {
    showToast('Select a Decision node, then press C for Match / Case', { gold: true });
    return;
  }

  closeQuickAdd();
  closeCasePrompt();
  closeExportPopover();
  closeInlineEditor(true);

  const chainInfo = getMatchCaseChainInfo(state.project, decisionNodeId);
  const isAppend = Boolean(chainInfo);

  state.casePrompt = {
    open: true,
    mode: isAppend ? 'append' : 'convert',
    decisionNodeId,
    openedAt: performance.now(),
  };

  if (isAppend) {
    dom.casePromptTitle.textContent = 'Add Cases to Chain';
    dom.casePromptLabel.textContent = `Add how many cases? (${chainInfo.count} existing)`;
    dom.caseSubmitBtn.textContent = 'Add';
    dom.casePromptHint.textContent = 'Appends new cases cleanly right before Default';
    dom.caseCountInput.value = '1';
  } else {
    dom.casePromptTitle.textContent = 'Match / Case Chain';
    dom.casePromptLabel.textContent = 'How many cases?';
    dom.caseSubmitBtn.textContent = 'Build';
    dom.casePromptHint.textContent = 'Yes → right · No → next case · End → Default';
    dom.caseCountInput.value = '3';
  }

  dom.casePromptPopup.classList.remove('hidden');
  positionCasePrompt();
  dom.caseCountInput.focus();
  dom.caseCountInput.select();
}

function closeCasePrompt() {
  if (!state.casePrompt.open) return;
  state.casePrompt.open = false;
  state.casePrompt.decisionNodeId = null;
  dom.casePromptPopup.classList.add('hidden');
  dom.viewport.focus();
}

function submitCasePrompt() {
  if (!state.casePrompt.open || !state.casePrompt.decisionNodeId) return;
  const { decisionNodeId, mode } = state.casePrompt;
  const rawCount = parseInt(dom.caseCountInput.value, 10);
  if (!Number.isFinite(rawCount) || rawCount < 1) {
    showToast('Enter a case count between 1 and 20', { gold: true });
    return;
  }
  const clamped = Math.min(20, rawCount);
  closeCasePrompt();

  if (mode === 'append') {
    const res = appendCasesToMatchCase(state.project, decisionNodeId, clamped);
    if (res.error) {
      showToast(res.error, { gold: true });
      return;
    }
    commitProjectChange(res.project, { focusNodeId: res.focusNodeId });
    showToast(
      `Added ${res.addedCount} case${res.addedCount === 1 ? '' : 's'} (${res.totalCases} total)`,
      { gold: true }
    );
    return;
  }

  const res = convertDecisionToMatchCase(state.project, decisionNodeId, clamped);
  if (res.error) {
    showToast(res.error, { gold: true });
    return;
  }

  commitProjectChange(res.project, { focusNodeId: res.focusNodeId });
  showToast(`Created ${res.caseCount}-case match chain · → Yes, ↓ next / Default`, { gold: true });
}

// ============================================================================
// Inline Label Editor
// ============================================================================
function positionInlineEditor() {
  if (!state.editor.open || !state.editor.nodeId) return;
  const nl = state.layout?.nodeMap.get(state.editor.nodeId);
  if (!nl) return;

  const center = worldToScreen(nl.cx, nl.cy);
  dom.inlineWrap.style.left = `${Math.round(center.x)}px`;
  dom.inlineWrap.style.top = `${Math.round(center.y)}px`;
  const scaledW = Math.max(176, Math.min(290, nl.width * state.view.scale));
  dom.inlineInput.style.width = `${Math.round(scaledW)}px`;
}

function autoResizeInlineInput() {
  dom.inlineInput.style.height = 'auto';
  dom.inlineInput.style.height = `${Math.max(36, dom.inlineInput.scrollHeight)}px`;
}

function openInlineEditor(nodeId, { selectAll = true, triggerKey = null } = {}) {
  const node = getNode(state.project, nodeId);
  if (!node || node.type === NODE_TYPES.PLACEHOLDER) return;

  closeQuickAdd();
  closeCasePrompt();
  closeExportPopover();

  const editValue = node.isSubroutineStart
    ? extractSubroutineNameFromStart(node.label)
    : node.label;

  state.editor = {
    open: true,
    nodeId,
    originalLabel: editValue,
    ignoreTriggerKey: triggerKey,
    openedAt: performance.now(),
  };

  dom.inlineInput.value = editValue;
  dom.inlineWrap.classList.remove('hidden');
  recomputeAndRender();
  positionInlineEditor();
  autoResizeInlineInput();

  // Focus immediately (and keep default label cleanly selected); beforeinput guard swallows any trailing char from the shortcut key
  dom.inlineInput.focus();
  if (selectAll) {
    dom.inlineInput.select();
  } else {
    dom.inlineInput.setSelectionRange(editValue.length, editValue.length);
  }
}

function closeInlineEditor(commit = true) {
  if (!state.editor.open) return;
  const { nodeId, originalLabel } = state.editor;
  const typedValue = dom.inlineInput.value;

  state.editor.open = false;
  state.editor.nodeId = null;
  dom.inlineWrap.classList.add('hidden');

  if (commit && nodeId) {
    const trimmed = typedValue.trim();
    if (trimmed && trimmed !== originalLabel) {
      const updated = updateNodeLabel(state.project, nodeId, trimmed);
      commitProjectChange(updated, { focusNodeId: nodeId });
    } else {
      recomputeAndRender();
    }
  } else {
    recomputeAndRender();
  }

  dom.viewport.focus();
}

// ============================================================================
// File Management (.flow) & High-Resolution PNG Export
// ============================================================================
function loadProjectFromText(rawText, filePath = null) {
  try {
    const parsed = parseFlowProject(rawText);
    closeQuickAdd();
    closeInlineEditor(false);
    state.project = history.reset(parsed);
    state.selectedNodeId = parsed.main.rootId;
    state.selectedEdgeId = null;
    state.currentFilePath = filePath;
    state.isDirty = false;
    recomputeAndRender();
    zoomToFit(false);
    showToast(`Opened "${parsed.metadata.title}"`);
    dom.viewport.focus();
  } catch (err) {
    showToast(err.message || 'Failed to parse .flow file', { gold: true, duration: 3500 });
  }
}

function handleNewProject() {
  closeQuickAdd();
  closeInlineEditor(false);
  const fresh = createNewProject('Untitled Flow');
  state.project = history.reset(fresh);
  state.selectedNodeId = fresh.main.rootId;
  state.selectedEdgeId = null;
  state.currentFilePath = null;
  state.isDirty = false;
  recomputeAndRender();
  zoomToFit(false);
  showToast('New Flow created — press Enter on Start to build');
  dom.viewport.focus();
}

async function handleOpenProject() {
  closeQuickAdd();
  closeInlineEditor(true);

  if (window.flowgoAPI?.openFlowDialog) {
    const res = await window.flowgoAPI.openFlowDialog();
    if (!res.canceled && res.content) {
      loadProjectFromText(res.content, res.filePath);
    }
    return;
  }

  // Browser fallback
  dom.browserFileInput.value = '';
  dom.browserFileInput.click();
}

async function handleSaveProject(forceSaveAs = false) {
  closeInlineEditor(true);
  const json = serializeFlowProject(state.project);
  const defaultName = state.project.metadata?.title || 'untitled-flow';

  if (window.flowgoAPI?.saveFlowDialog) {
    const res = await window.flowgoAPI.saveFlowDialog({
      content: json,
      defaultName,
      filePath: forceSaveAs ? null : state.currentFilePath,
    });
    if (!res.canceled) {
      state.currentFilePath = res.filePath;
      state.isDirty = false;
      updateWindowTitleAndBadge();
      showToast(`Saved ${res.filePath.split(/[\\/]/).pop()}`);
    }
    return;
  }

  // Browser fallback download
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = defaultName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow';
  a.href = url;
  a.download = `${slug}.flow`;
  a.click();
  URL.revokeObjectURL(url);
  state.isDirty = false;
  updateWindowTitleAndBadge();
  showToast(`Downloaded ${slug}.flow`);
}

function updateExportDimsPreview() {
  if (!state.layout) return;
  const bgLabel = state.exportTransparent ? 'Transparent' : 'Everblack #090C0B';
  if (state.exportSeparateZip) {
    const count = state.layout.lanes.length;
    dom.exportDimsPreview.textContent = `${bgLabel} · ${state.exportScale}x · ${count} PNG${count === 1 ? '' : 's'} in .zip`;
    dom.btnConfirmExport.textContent = 'Save PNGs (.zip)';
  } else {
    dom.exportDimsPreview.textContent = `${bgLabel} · ${state.exportScale}x Retina`;
    dom.btnConfirmExport.textContent = 'Save PNG';
  }
}

function toggleExportPopover() {
  closeQuickAdd();
  closeInlineEditor(true);
  dom.exportPopover.classList.toggle('hidden');
  updateExportDimsPreview();
}

function closeExportPopover() {
  dom.exportPopover.classList.add('hidden');
}

async function handleConfirmExportPng() {
  closeExportPopover();
  const defaultName = state.project.metadata?.title || 'flowgo-diagram';

  try {
    if (state.exportSeparateZip) {
      const result = await exportLanesToZip(state.layout, {
        scale: state.exportScale,
        transparent: state.exportTransparent,
        margin: 56,
      });

      if (window.flowgoAPI?.exportZipDialog) {
        const res = await window.flowgoAPI.exportZipDialog({
          zipBytes: result.zipBytes,
          defaultName,
        });
        if (!res.canceled) {
          showToast(
            `Exported ${result.fileCount} PNG${result.fileCount === 1 ? '' : 's'} in .zip (${result.scale}x)`
          );
        }
        return;
      }

      // Browser fallback download
      const blob = new Blob([result.zipBytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug =
        defaultName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow';
      a.href = url;
      a.download = `${slug}-pngs-${result.scale}x.zip`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        `Exported ${result.fileCount} PNG${result.fileCount === 1 ? '' : 's'} in .zip (${result.scale}x)`
      );
      return;
    }

    const result = await exportLayoutToPng(state.layout, {
      scale: state.exportScale,
      transparent: state.exportTransparent,
      margin: 56,
    });

    if (window.flowgoAPI?.exportPngDialog) {
      const res = await window.flowgoAPI.exportPngDialog({
        dataUrl: result.dataUrl,
        defaultName,
      });
      if (!res.canceled) {
        showToast(`Exported PNG (${result.width}×${result.height}px @ ${result.scale}x)`);
      }
      return;
    }

    // Browser fallback download
    const a = document.createElement('a');
    const slug = defaultName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow';
    a.href = result.dataUrl;
    a.download = `${slug}-${result.scale}x.png`;
    a.click();
    showToast(`Exported PNG (${result.width}×${result.height}px @ ${result.scale}x)`);
  } catch (err) {
    showToast(`PNG export failed: ${err.message}`, { gold: true, duration: 3200 });
  }
}

// ============================================================================
// Undo / Redo / Delete / Reorder
// ============================================================================
function handleUndo() {
  closeQuickAdd();
  closeInlineEditor(false);
  const prev = history.undo();
  if (!prev) return;
  state.project = prev;
  state.isDirty = true;
  recomputeAndRender();
  showToast('Undid last action');
}

function handleRedo() {
  closeQuickAdd();
  closeInlineEditor(false);
  const next = history.redo();
  if (!next) return;
  state.project = next;
  state.isDirty = true;
  recomputeAndRender();
  showToast('Redid action');
}

function handleDeleteSelection() {
  if (state.selectedEdgeId) {
    const res = deleteLoopEdge(state.project, state.selectedEdgeId);
    if (res.project !== state.project) {
      commitProjectChange(res.project, { focusNodeId: res.focusNodeId });
      showToast('Removed loop connection');
    }
    return;
  }

  if (!state.selectedNodeId) return;
  const lane = findLaneByNodeId(state.project, state.selectedNodeId);
  const node = lane?.nodes[state.selectedNodeId];
  if (!lane || !node) return;

  if (node.id === lane.rootId) {
    showToast('Cannot delete lane Start node', { gold: true });
    return;
  }
  if (node.type === NODE_TYPES.PLACEHOLDER) {
    return;
  }

  const res = deleteNode(state.project, state.selectedNodeId);
  if (res.project !== state.project) {
    commitProjectChange(res.project, { focusNodeId: res.focusNodeId });
    showToast('Removed block');
  }
}

function handleReorder(direction) {
  if (!state.selectedNodeId) return;
  const node = getNode(state.project, state.selectedNodeId);
  if (!node) return;

  if (node.type === NODE_TYPES.DECISION && (direction === 'left' || direction === 'right')) {
    const updated = swapDecisionBranches(state.project, node.id);
    if (updated !== state.project) {
      commitProjectChange(updated, { focusNodeId: node.id });
      showToast('Swapped Yes / No branches');
    }
    return;
  }

  if (direction === 'up' || direction === 'down') {
    const updated = reorderLinearNode(state.project, node.id, direction);
    if (updated !== state.project) {
      commitProjectChange(updated, { focusNodeId: node.id });
      showToast(`Moved block ${direction}`);
    }
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// Event Bindings
// ============================================================================
function bindEvents() {
  // Top bar actions
  dom.btnNew.addEventListener('click', handleNewProject);
  dom.btnOpen.addEventListener('click', handleOpenProject);
  dom.btnSave.addEventListener('click', () => handleSaveProject(false));
  dom.btnUndo.addEventListener('click', handleUndo);
  dom.btnRedo.addEventListener('click', handleRedo);
  dom.btnZoomFit.addEventListener('click', () => zoomToFit(true));

  dom.titleInput.addEventListener('change', () => {
    const updated = updateProjectTitle(state.project, dom.titleInput.value);
    commitProjectChange(updated, { ensureVisible: false });
  });
  dom.titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') {
      dom.titleInput.blur();
      dom.viewport.focus();
    }
  });

  // Export popover controls
  dom.btnExportPng.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleExportPopover();
  });

  dom.exportPopover.addEventListener('click', (e) => {
    e.stopPropagation();
    const scaleBtn = e.target.closest('[data-export-scale]');
    if (scaleBtn) {
      state.exportScale = Number(scaleBtn.dataset.exportScale) || 2;
      for (const b of dom.exportPopover.querySelectorAll('[data-export-scale]')) {
        b.classList.toggle('is-active', Number(b.dataset.exportScale) === state.exportScale);
      }
      updateExportDimsPreview();
    }
  });

  dom.exportTransparent.addEventListener('change', () => {
    state.exportTransparent = dom.exportTransparent.checked;
    updateExportDimsPreview();
  });

  dom.exportSeparateZip.addEventListener('change', () => {
    state.exportSeparateZip = dom.exportSeparateZip.checked;
    updateExportDimsPreview();
  });

  dom.btnConfirmExport.addEventListener('click', handleConfirmExportPng);

  // Browser fallback file picker
  dom.browserFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    loadProjectFromText(text, file.name);
  });

  // Quick-add popup clicks
  dom.quickAddBranchBar.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-branch-port]');
    if (!tab) return;
    state.popup.branchPort = tab.dataset.branchPort;
    state.popup.activeIndex = 0;
    renderQuickAddPopup();
  });

  dom.quickAddList.addEventListener('click', (e) => {
    const itemBtn = e.target.closest('.quick-add-item');
    if (!itemBtn || itemBtn.disabled) return;
    if (state.popup.mode === 'add') {
      executeQuickAddChoice(Number(itemBtn.dataset.qaIndex));
    } else {
      executeLoopTargetChoice(itemBtn.dataset.targetId);
    }
  });

  dom.quickAddList.addEventListener('mousemove', (e) => {
    const itemBtn = e.target.closest('.quick-add-item');
    if (!itemBtn || itemBtn.disabled) return;
    const idx =
      state.popup.mode === 'add'
        ? Number(itemBtn.dataset.qaIndex)
        : Number(itemBtn.dataset.loopIndex);
    if (Number.isFinite(idx) && idx !== state.popup.activeIndex) {
      state.popup.activeIndex = idx;
      for (const el of dom.quickAddList.querySelectorAll('.quick-add-item')) {
        el.classList.remove('is-active');
      }
      itemBtn.classList.add('is-active');
    }
  });

  // Match / Case prompt events
  dom.casePromptForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitCasePrompt();
  });
  dom.caseCountInput.addEventListener('beforeinput', (e) => {
    if (performance.now() - state.casePrompt.openedAt < 120 && e.data?.toLowerCase() === 'c') {
      e.preventDefault();
    }
  });
  dom.caseCountInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCasePrompt();
    }
  });

  // Inline editor events
  dom.inlineInput.addEventListener('beforeinput', (e) => {
    if (
      state.editor.ignoreTriggerKey &&
      performance.now() - state.editor.openedAt < 120 &&
      e.data === state.editor.ignoreTriggerKey
    ) {
      e.preventDefault();
      state.editor.ignoreTriggerKey = null;
      return;
    }
    state.editor.ignoreTriggerKey = null;
  });
  dom.inlineInput.addEventListener('keyup', (e) => {
    if (state.editor.ignoreTriggerKey && e.key === state.editor.ignoreTriggerKey) {
      state.editor.ignoreTriggerKey = null;
    }
  });
  dom.inlineInput.addEventListener('input', autoResizeInlineInput);
  dom.inlineInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeInlineEditor(false);
    } else if (e.key === 'Enter' && (!e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      closeInlineEditor(true);
    }
  });
  dom.inlineInput.addEventListener('blur', () => {
    if (state.editor.open) {
      closeInlineEditor(true);
    }
  });

  // Canvas pointer interactions (click nodes, jump pills, pan canvas)
  dom.svg.addEventListener('mousedown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    closeExportPopover();

    // Check interactive SVG badges first
    const jumpCallerBtn = e.target.closest('[data-action="jump-caller"]');
    if (jumpCallerBtn) {
      e.stopPropagation();
      const subId = jumpCallerBtn.dataset.subId;
      const callers = getSubroutineCallers(state.project, subId);
      if (callers.length > 0) {
        selectNode(callers[0].nodeId, { center: true });
        showToast('Returned to Caller node');
      }
      return;
    }

    const jumpSubBtn = e.target.closest('[data-action="jump-subroutine"]');
    if (jumpSubBtn) {
      e.stopPropagation();
      const subLane = findLaneById(state.project, jumpSubBtn.dataset.subId);
      if (subLane) {
        selectNode(subLane.rootId, { center: true });
        showToast(`Jumped to Subroutine: ${subLane.name}`, { gold: true });
      }
      return;
    }

    const openAddHint = e.target.closest('[data-action="open-add"]');
    if (openAddHint) {
      e.stopPropagation();
      openQuickAdd(openAddHint.dataset.nodeId);
      return;
    }

    const nodeGroup = e.target.closest('.fg-node');
    if (nodeGroup && e.button === 0) {
      e.stopPropagation();
      const nodeId = nodeGroup.dataset.nodeId;

      // If in Loop target mode and user clicked an eligible target node on canvas -> connect immediately!
      if (state.popup.open && state.popup.mode === 'loop') {
        const isEligible = state.popup.loopTargets.some((t) => t.id === nodeId);
        if (isEligible) {
          executeLoopTargetChoice(nodeId);
          return;
        }
      }

      if (state.editor.open && state.editor.nodeId !== nodeId) {
        closeInlineEditor(true);
      }
      if (state.popup.open && state.popup.anchorNodeId !== nodeId) {
        closeQuickAdd();
      }

      selectNode(nodeId, { panIfSubroutine: true });
      dom.viewport.focus();

      // Single-clicking an interactive placeholder opens the quick-add menu right away
      const clickedNode = getNode(state.project, nodeId);
      if (clickedNode?.type === NODE_TYPES.PLACEHOLDER) {
        openQuickAdd(nodeId);
      }
      return;
    }

    const edgeGroup = e.target.closest('.fg-edge-loop');
    if (edgeGroup && e.button === 0) {
      e.stopPropagation();
      closeQuickAdd();
      closeInlineEditor(true);
      state.selectedEdgeId = edgeGroup.dataset.edgeId;
      recomputeAndRender();
      dom.viewport.focus();
      showToast('Loop selected · Press Delete to remove', { gold: true });
      return;
    }

    // Pan empty canvas
    closeQuickAdd();
    closeCasePrompt();
    closeInlineEditor(true);
    state.isPanning = true;
    state.panStart = {
      x: e.clientX,
      y: e.clientY,
      viewX: state.view.x,
      viewY: state.view.y,
    };
    dom.viewport.classList.add('is-panning');
    dom.viewport.focus();
  });

  dom.svg.addEventListener('dblclick', (e) => {
    const nodeGroup = e.target.closest('.fg-node');
    if (!nodeGroup) return;
    e.stopPropagation();
    const nodeId = nodeGroup.dataset.nodeId;
    const node = getNode(state.project, nodeId);
    if (node && node.type !== NODE_TYPES.PLACEHOLDER) {
      openInlineEditor(nodeId, { selectAll: true });
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!state.isPanning) return;
    state.view.x = state.panStart.viewX + (e.clientX - state.panStart.x);
    state.view.y = state.panStart.viewY + (e.clientY - state.panStart.y);
    applyViewportTransform();
  });

  window.addEventListener('mouseup', () => {
    if (!state.isPanning) return;
    state.isPanning = false;
    dom.viewport.classList.remove('is-panning');
  });

  // Smooth Wheel Zoom around pointer (or Pan when Shift/trackpad)
  dom.viewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = dom.viewport.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.09 : 1 / 1.09;
      const nextScale = Math.max(0.2, Math.min(2.4, state.view.scale * factor));
      const ratio = nextScale / state.view.scale;

      state.view.x = mouseX - (mouseX - state.view.x) * ratio;
      state.view.y = mouseY - (mouseY - state.view.y) * ratio;
      state.view.scale = nextScale;
      applyViewportTransform();
    },
    { passive: false }
  );

  // Close export popover when clicking outside
  window.addEventListener('click', (e) => {
    if (!dom.exportPopover.classList.contains('hidden') && !e.target.closest('.export-menu-anchor')) {
      closeExportPopover();
    }
  });

  // Global Keyboard-First Workflow Handler
  window.addEventListener('keydown', (e) => {
    const isMeta = e.ctrlKey || e.metaKey;
    const activeTag = document.activeElement?.tagName;
    const inTextInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    // Global file/history/view shortcuts
    if (isMeta) {
      const key = e.key.toLowerCase();
      if (key === 'z' && !inTextInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (key === 'y' && !inTextInput) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (key === 's') {
        e.preventDefault();
        handleSaveProject(e.shiftKey);
        return;
      }
      if (key === 'o') {
        e.preventDefault();
        handleOpenProject();
        return;
      }
      if (key === 'n') {
        e.preventDefault();
        handleNewProject();
        return;
      }
      if (key === 'e') {
        e.preventDefault();
        toggleExportPopover();
        return;
      }
      if (key === '0') {
        e.preventDefault();
        zoomToFit(true);
        return;
      }
    }

    if (inTextInput) return;

    // Quick-Add / Loop-Picker keyboard navigation
    if (state.popup.open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeQuickAdd();
        return;
      }

      if (state.popup.mode === 'add') {
        const options = getQuickAddOptionsForAnchor(state.popup.anchorNodeId);
        const anchorNode = getNode(state.project, state.popup.anchorNodeId);

        if (anchorNode?.type === NODE_TYPES.DECISION && (e.key === 'Tab' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          state.popup.branchPort = state.popup.branchPort === 'yes' ? 'no' : 'yes';
          state.popup.activeIndex = 0;
          renderQuickAddPopup();
          return;
        }

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          let nextIdx = state.popup.activeIndex;
          for (let step = 0; step < options.length; step++) {
            nextIdx = (nextIdx + dir + options.length) % options.length;
            if (!options[nextIdx].disabled) break;
          }
          state.popup.activeIndex = nextIdx;
          renderQuickAddPopup();
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          executeQuickAddChoice(state.popup.activeIndex);
          return;
        }

        // Single-key shortcuts 1-6
        const num = Number(e.key);
        if (num >= 1 && num <= options.length) {
          e.preventDefault();
          e.stopPropagation();
          executeQuickAddChoice(num - 1, e.key);
          return;
        }
      } else if (state.popup.mode === 'loop') {
        const len = state.popup.loopTargets.length;
        if (e.key === 'Backspace' || e.key === 'ArrowLeft') {
          e.preventDefault();
          state.popup.mode = 'add';
          state.popup.activeIndex = 5;
          recomputeAndRender();
          renderQuickAddPopup();
          return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && len > 0) {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          state.popup.activeIndex = (state.popup.activeIndex + dir + len) % len;
          renderQuickAddPopup();
          return;
        }
        if (e.key === 'Enter' && len > 0) {
          e.preventDefault();
          const target = state.popup.loopTargets[state.popup.activeIndex];
          if (target) executeLoopTargetChoice(target.id);
          return;
        }
      }
      return;
    }

    // Canvas-level keyboard workflow
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.selectedNodeId) {
        openQuickAdd(state.selectedNodeId);
      }
      return;
    }

    if (e.key === 'F2' || e.key === ' ') {
      if (state.selectedNodeId) {
        const node = getNode(state.project, state.selectedNodeId);
        if (node && node.type !== NODE_TYPES.PLACEHOLDER) {
          e.preventDefault();
          openInlineEditor(state.selectedNodeId, { selectAll: true });
        }
      }
      return;
    }

    if (e.key.toLowerCase() === 'c' && !e.altKey) {
      if (state.selectedNodeId) {
        const node = getNode(state.project, state.selectedNodeId);
        if (node?.type === NODE_TYPES.DECISION) {
          e.preventDefault();
          e.stopPropagation();
          openCasePrompt(state.selectedNodeId);
        } else {
          showToast('Select a Decision node, then press C for Match / Case', { gold: true });
        }
      }
      return;
    }

    if (e.key.toLowerCase() === 'g' && !e.altKey) {
      e.preventDefault();
      jumpSubroutineOrCaller();
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleDeleteSelection();
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.altKey) handleReorder('up');
      else navigateByArrow('up');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (e.altKey) handleReorder('down');
      else navigateByArrow('down');
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (e.altKey) handleReorder('left');
      else navigateByArrow('left');
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.altKey) handleReorder('right');
      else navigateByArrow('right');
      return;
    }

    if (e.key === 'Escape') {
      closeExportPopover();
      closeCasePrompt();
      state.selectedEdgeId = null;
      recomputeAndRender();
    }
  });

  // Drag-and-drop .flow file loading onto app window
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dom.dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dom.dropOverlay.classList.add('hidden');
    }
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.flow') && !file.name.toLowerCase().endsWith('.json')) {
      showToast('Please drop a .flow project file', { gold: true });
      return;
    }
    const text = await file.text();
    loadProjectFromText(text, file.path || file.name);
  });

  // Electron native menu IPC listener
  if (window.flowgoAPI?.onMenuAction) {
    window.flowgoAPI.onMenuAction((action) => {
      switch (action) {
        case 'new': handleNewProject(); break;
        case 'open': handleOpenProject(); break;
        case 'save': handleSaveProject(false); break;
        case 'save-as': handleSaveProject(true); break;
        case 'export-png': toggleExportPopover(); break;
        case 'undo': handleUndo(); break;
        case 'redo': handleRedo(); break;
        case 'zoom-fit': zoomToFit(true); break;
      }
    });
  }

  window.addEventListener('resize', () => {
    if (state.popup.open) positionQuickAddPopup();
    if (state.editor.open) positionInlineEditor();
  });
}

// ============================================================================
// Bootstrap
// ============================================================================
function init() {
  dom.svgDefsHost.innerHTML = getCanvasDefsMarkup();
  bindEvents();
  recomputeAndRender();
  requestAnimationFrame(() => {
    zoomToFit(false);
    dom.viewport.focus();
  });
}

init();
