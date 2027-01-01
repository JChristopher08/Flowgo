import { FONTS, NODE_TYPES, SIZE_RULES, THEME } from './constants.js';

export function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds a clean 90-degree orthogonal SVG path with subtle precision corner fillets.
 */
export function buildOrthogonalPath(points, cornerRadius = 6) {
  if (!points || points.length < 2) return '';
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);
    if (r < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const p1x = curr.x - (v1x / len1) * r;
    const p1y = curr.y - (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    d += ` L ${p1x.toFixed(2)} ${p1y.toFixed(2)} Q ${curr.x} ${curr.y} ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
  }

  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function buildDefsMarkup({ includeDotGrid = false, isExport = false } = {}) {
  const glowFilter = isExport
    ? ''
    : `
      <filter id="fg-selected-glow" x="-24%" y="-36%" width="148%" height="172%">
        <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="${THEME.selectedFill}" flood-opacity="0.9" />
        <feDropShadow dx="0" dy="0" stdDeviation="2" flood-color="${THEME.selectedBorder}" flood-opacity="0.35" />
      </filter>
      <filter id="fg-gold-glow" x="-24%" y="-36%" width="148%" height="172%">
        <feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="${THEME.accentGold}" flood-opacity="0.45" />
      </filter>
    `;

  const dotPattern = includeDotGrid
    ? `
      <pattern id="fg-export-dots" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="12" cy="12" r="1.25" fill="${THEME.dotGrid}" />
      </pattern>
    `
    : '';

  return `
    <defs>
      <marker id="fg-arrow-default" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${THEME.connector}" />
      </marker>
      <marker id="fg-arrow-selected" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${THEME.selectedBorder}" />
      </marker>
      <marker id="fg-arrow-gold" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${THEME.accentGold}" />
      </marker>
      ${glowFilter}
      ${dotPattern}
    </defs>
  `;
}

function renderLaneMarkup(laneLayout, state, isExport, transparent = false) {
  const { frame, isSubroutine, id, title, index } = laneLayout;
  const hasMultipleLanes = state.totalLanes > 1;
  const isHighlighted = !isExport && state.highlightedLaneId === id;

  // Main lane doesn't need a heavy box when it's the sole lane, keeping the Everblack canvas pure and uncluttered
  if (!isSubroutine && !hasMultipleLanes) {
    return '';
  }

  const borderColor = isHighlighted
    ? THEME.accentGold
    : isSubroutine
      ? THEME.panelBorder
      : THEME.laneBorder;

  const badgeText = isSubroutine
    ? `SUBROUTINE ${String(index).padStart(2, '0')}`
    : 'MAIN FLOW';

  const badgeDotFill = isSubroutine ? THEME.accentGold : THEME.nodeBorder;

  // Interactive jump-back button for subroutines in live mode
  const jumpButton =
    isSubroutine && !isExport
      ? `
        <g class="fg-lane-jump" data-action="jump-caller" data-sub-id="${escapeXml(id)}" style="cursor:pointer;">
          <rect x="${frame.right - 122}" y="${frame.top + 11}" width="108" height="24" rx="4"
            fill="${THEME.panelBg}" stroke="${isHighlighted ? THEME.accentGold : THEME.panelBorder}" stroke-width="1" />
          <text x="${frame.right - 68}" y="${frame.top + 26.5}" text-anchor="middle"
            fill="${THEME.textBone}" font-family="${escapeXml(FONTS.mono)}" font-size="10.5" font-weight="500">← Caller [G]</text>
        </g>
      `
      : '';

  return `
    <g class="fg-lane ${isHighlighted ? 'is-highlighted' : ''}" data-lane-id="${escapeXml(id)}">
      <rect
        x="${frame.x}" y="${frame.y}"
        width="${frame.width}" height="${frame.height}"
        rx="10"
        fill="${isExport && transparent ? 'none' : THEME.laneBg}"
        fill-opacity="${isExport && transparent ? '0' : isSubroutine ? '0.78' : '0.45'}"
        stroke="${borderColor}"
        stroke-width="${isHighlighted ? '1.5' : '1'}"
        stroke-dasharray="${isSubroutine ? 'none' : '4 4'}"
      />
      <line
        x1="${frame.x}" y1="${frame.y + frame.headerHeight}"
        x2="${frame.right}" y2="${frame.y + frame.headerHeight}"
        stroke="${borderColor}"
        stroke-opacity="0.6"
        stroke-width="1"
      />
      <circle cx="${frame.x + 18}" cy="${frame.y + frame.headerHeight / 2}" r="3.5" fill="${badgeDotFill}" />
      <text
        x="${frame.x + 29}" y="${frame.y + frame.headerHeight / 2 + 3.5}"
        fill="${isSubroutine ? THEME.accentGold : THEME.textMuted}"
        font-family="${escapeXml(FONTS.mono)}"
        font-size="10.5"
        font-weight="600"
        letter-spacing="0.08em"
      >${escapeXml(badgeText)}</text>
      ${
        isSubroutine
          ? `<text
              x="${frame.x + 132}" y="${frame.y + frame.headerHeight / 2 + 4}"
              fill="${THEME.textPrimary}"
              font-family="${escapeXml(FONTS.sans)}"
              font-size="12.5"
              font-weight="600"
            >${escapeXml(title)}</text>`
          : ''
      }
      ${jumpButton}
    </g>
  `;
}

function renderEdgeMarkup(edgeLayout, state, isExport) {
  const { id, kind, port, label, points, badgePos } = edgeLayout;
  const d = buildOrthogonalPath(points, 6);
  const isSelected = !isExport && state.selectedEdgeId === id;
  const isLoop = kind === 'loop';
  const isNo = port === 'no';
  const isYes = port === 'yes';

  let stroke = THEME.connector;
  let marker = 'url(#fg-arrow-default)';
  let dash = 'none';

  if (isSelected) {
    stroke = THEME.selectedBorder;
    marker = 'url(#fg-arrow-selected)';
  } else if (isLoop) {
    stroke = THEME.accentGold;
    marker = 'url(#fg-arrow-gold)';
    dash = '6 4';
  }

  let badgeMarkup = '';
  if (label && badgePos) {
    const textWidth = Math.max(28, label.length * 7.2 + 14);
    const pillW = Math.round(textWidth);
    const pillH = 20;
    const rx = badgePos.x - pillW / 2;
    const ry = badgePos.y - pillH / 2;

    let bg = THEME.panelBg;
    let bStroke = THEME.panelBorder;
    let textFill = THEME.textBone;

    if (isYes) {
      bg = THEME.yesBg;
      bStroke = THEME.yesBorder;
      textFill = THEME.yesText;
    } else if (isNo || isLoop) {
      bg = THEME.accentGoldSoft;
      bStroke = THEME.accentGold;
      textFill = THEME.accentGoldText;
    }

    badgeMarkup = `
      <g class="fg-edge-badge">
        <rect x="${rx}" y="${ry}" width="${pillW}" height="${pillH}" rx="4"
          fill="${bg}" stroke="${bStroke}" stroke-width="1" />
        <text x="${badgePos.x}" y="${badgePos.y + 3.5}" text-anchor="middle"
          fill="${textFill}" font-family="${escapeXml(FONTS.mono)}" font-size="10.5" font-weight="600"
        >${escapeXml(label)}</text>
      </g>
    `;
  }

  // Wider transparent hit area for selecting loop edges cleanly
  const hitArea =
    !isExport && isLoop
      ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="14" style="cursor:pointer;" />`
      : '';

  return `
    <g class="fg-edge fg-edge-${kind} ${isSelected ? 'is-selected' : ''}" data-edge-id="${escapeXml(id)}" data-edge-kind="${kind}">
      ${hitArea}
      <path
        d="${d}"
        fill="none"
        stroke="${stroke}"
        stroke-width="${isSelected ? '2.2' : '1.6'}"
        stroke-dasharray="${dash}"
        stroke-linejoin="round"
        stroke-linecap="round"
        marker-end="${marker}"
      />
      ${badgeMarkup}
    </g>
  `;
}

function renderNodeText(nodeLayout, fill) {
  const { lines, cx, cy, fontSize, lineHeight } = nodeLayout;
  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2 + fontSize * 0.35;

  const tspans = lines
    .map(
      (line, idx) =>
        `<tspan x="${cx}" y="${(startY + idx * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`
    )
    .join('');

  return `
    <text
      text-anchor="middle"
      fill="${fill}"
      font-family="${escapeXml(FONTS.sans)}"
      font-size="${fontSize}"
      font-weight="500"
      style="user-select:none;pointer-events:none;"
    >${tspans}</text>
  `;
}

function renderNodeMarkup(nodeLayout, state, isExport) {
  const { id, node, x, y, width, height, cx, cy, left, right, top, bottom } = nodeLayout;
  const isSelected = !isExport && state.selectedNodeId === id;
  const isLoopTarget = !isExport && state.loopTargetIds && state.loopTargetIds.has(id);
  const isLinkedSubCaller =
    !isExport &&
    node.type === NODE_TYPES.SUBROUTINE &&
    state.highlightedLaneId &&
    node.subroutineId === state.highlightedLaneId;

  // Placeholder slot rendering
  if (node.type === NODE_TYPES.PLACEHOLDER) {
    if (isExport) {
      // In PNG export, render placeholders subtly dimmed so unfinished drafts remain clear
      return `
        <g class="fg-node fg-node-placeholder" data-node-id="${escapeXml(id)}">
          <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="6"
            fill="${THEME.placeholderBg}" stroke="${THEME.placeholderBorder}" stroke-width="1.2" stroke-dasharray="5 4" />
          <text x="${cx}" y="${cy + 4}" text-anchor="middle"
            fill="${THEME.textMuted}" font-family="${escapeXml(FONTS.mono)}" font-size="11"
          >${escapeXml(node.label)}</text>
        </g>
      `;
    }

    const stroke = isSelected ? THEME.selectedBorder : THEME.placeholderBorder;
    const fill = isSelected ? THEME.selectedFill : THEME.placeholderBg;
    const textFill = isSelected ? THEME.textPrimary : THEME.textMuted;
    const filterAttr = isSelected ? 'filter="url(#fg-selected-glow)"' : '';

    return `
      <g class="fg-node fg-node-placeholder ${isSelected ? 'is-selected' : ''}" data-node-id="${escapeXml(id)}" ${filterAttr} style="cursor:pointer;">
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="6"
          fill="${fill}" stroke="${stroke}" stroke-width="${isSelected ? '1.5' : '1.25'}" stroke-dasharray="${isSelected ? 'none' : '5 4'}" />
        <text x="${cx}" y="${cy + 4}" text-anchor="middle"
          fill="${textFill}" font-family="${escapeXml(FONTS.mono)}" font-size="11" font-weight="500"
          style="user-select:none;pointer-events:none;"
        >+ ${escapeXml(node.label)}</text>
      </g>
    `;
  }

  let fill = THEME.nodeBg;
  let stroke = THEME.nodeBorder;
  let strokeWidth = '1.5';
  let filterAttr = '';
  let textFill = THEME.textPrimary;

  if (isSelected) {
    fill = THEME.selectedFill;
    stroke = THEME.selectedBorder;
    strokeWidth = '1.75';
    filterAttr = 'filter="url(#fg-selected-glow)"';
  } else if (isLoopTarget) {
    stroke = THEME.accentGold;
    strokeWidth = '1.75';
    filterAttr = 'filter="url(#fg-gold-glow)"';
  } else if (isLinkedSubCaller) {
    stroke = THEME.accentGold;
    strokeWidth = '1.75';
  }

  let shapeMarkup = '';

  switch (node.type) {
    case NODE_TYPES.START:
    case NODE_TYPES.END: {
      const r = height / 2;
      const accentDot =
        node.isSubroutineStart
          ? `<circle cx="${left + 16}" cy="${cy}" r="3.5" fill="${THEME.accentGold}" />`
          : node.type === NODE_TYPES.START
            ? `<circle cx="${left + 16}" cy="${cy}" r="3.5" fill="${THEME.selectedBorder}" />`
            : `<rect x="${left + 13}" y="${cy - 3.5}" width="7" height="7" rx="1.5" fill="${THEME.accentGold}" />`;

      shapeMarkup = `
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}" ry="${r}"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
        ${accentDot}
      `;
      break;
    }

    case NODE_TYPES.DECISION: {
      const pts = `${cx},${top} ${right},${cy} ${cx},${bottom} ${left},${cy}`;
      shapeMarkup = `
        <polygon points="${pts}"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="miter" />
      `;
      break;
    }

    case NODE_TYPES.IO: {
      const slant = SIZE_RULES.io.slant;
      const pts = `${left + slant},${top} ${right},${top} ${right - slant},${bottom} ${left},${bottom}`;
      shapeMarkup = `
        <polygon points="${pts}"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" />
      `;
      break;
    }

    case NODE_TYPES.SUBROUTINE: {
      const inset = SIZE_RULES.subroutine.barInset;
      const barStroke = isSelected ? THEME.selectedBorder : THEME.accentGold;
      shapeMarkup = `
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="4"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
        <line x1="${left + inset}" y1="${top + 1}" x2="${left + inset}" y2="${bottom - 1}"
          stroke="${barStroke}" stroke-width="1.5" />
        <line x1="${right - inset}" y1="${top + 1}" x2="${right - inset}" y2="${bottom - 1}"
          stroke="${barStroke}" stroke-width="1.5" />
      `;
      break;
    }

    case NODE_TYPES.PROCESS:
    default: {
      shapeMarkup = `
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="5"
          fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
      `;
      break;
    }
  }

  // Subtle interactive jump pill on selected Subroutine call block
  const subJumpPill =
    !isExport && isSelected && node.type === NODE_TYPES.SUBROUTINE && node.subroutineId
      ? `
        <g class="fg-node-sub-jump" data-action="jump-subroutine" data-sub-id="${escapeXml(node.subroutineId)}" style="cursor:pointer;">
          <rect x="${right - 78}" y="${top - 22}" width="78" height="18" rx="4"
            fill="${THEME.accentGoldSoft}" stroke="${THEME.accentGold}" stroke-width="1" />
          <text x="${right - 39}" y="${top - 9.5}" text-anchor="middle"
            fill="${THEME.accentGoldText}" font-family="${escapeXml(FONTS.mono)}" font-size="9.5" font-weight="600"
          >Open → [G]</text>
        </g>
      `
      : '';

  // Subtle Enter hint pill on selected node: below leaf nodes, or tucked cleanly on the right if outgoing edges exist
  const hasOutgoing = Boolean(state.nodesWithOutgoing && state.nodesWithOutgoing.has(id));
  const enterHintPill =
    !isExport &&
    isSelected &&
    !state.isEditing &&
    !state.isPopupOpen &&
    node.type !== NODE_TYPES.END &&
    !hasOutgoing
      ? `
        <g class="fg-enter-hint" data-action="open-add" data-node-id="${escapeXml(id)}" style="cursor:pointer;">
          <rect x="${cx - 44}" y="${bottom + 7}" width="88" height="18" rx="4"
            fill="${THEME.panelBg}" stroke="${THEME.panelBorder}" stroke-width="1" />
          <text x="${cx}" y="${bottom + 19}" text-anchor="middle"
            fill="${THEME.textMuted}" font-family="${escapeXml(FONTS.mono)}" font-size="9.5"
          >Enter to add</text>
        </g>
      `
      : '';

  return `
    <g class="fg-node fg-node-${node.type} ${isSelected ? 'is-selected' : ''} ${isLoopTarget ? 'is-loop-target' : ''}"
      data-node-id="${escapeXml(id)}"
      data-node-type="${escapeXml(node.type)}"
      ${filterAttr}
      style="cursor:pointer;">
      ${shapeMarkup}
      ${renderNodeText(nodeLayout, textFill)}
      ${subJumpPill}
      ${enterHintPill}
    </g>
  `;
}

/**
 * Renders the complete inner SVG scene markup into a live SVG viewport group.
 */
export function renderSceneMarkup(layout, state = {}, { isExport = false, transparent = false } = {}) {
  const nodesWithOutgoing = new Set(layout.edges.map((e) => e.edge.from));
  const fullState = {
    selectedNodeId: null,
    selectedEdgeId: null,
    highlightedLaneId: null,
    loopTargetIds: null,
    isEditing: false,
    isPopupOpen: false,
    totalLanes: layout.lanes.length,
    nodesWithOutgoing,
    ...state,
  };

  const lanesMarkup = layout.lanes
    .map((lane) => renderLaneMarkup(lane, fullState, isExport, transparent))
    .join('\n');
  const edgesMarkup = layout.edges.map((edge) => renderEdgeMarkup(edge, fullState, isExport)).join('\n');
  const nodesMarkup = layout.nodes.map((node) => renderNodeMarkup(node, fullState, isExport)).join('\n');

  return `
    <g class="fg-layer-lanes">${lanesMarkup}</g>
    <g class="fg-layer-edges">${edgesMarkup}</g>
    <g class="fg-layer-nodes">${nodesMarkup}</g>
  `;
}

/**
 * Returns the live SVG <defs> markup for the interactive canvas.
 */
export function getCanvasDefsMarkup() {
  return buildDefsMarkup({ includeDotGrid: false, isExport: false });
}

/**
 * Builds a complete standalone SVG document string for high-resolution PNG export.
 * Preserves the Everblack #090C0B background (or transparent if requested) and crisp vector typography.
 */
export function buildStandaloneSvg(layout, { transparent = false, margin = 48 } = {}) {
  // Compute tight content bounds around all lanes
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const lane of layout.lanes) {
    if (layout.lanes.length > 1 || lane.isSubroutine) {
      minX = Math.min(minX, lane.frame.left);
      minY = Math.min(minY, lane.frame.top);
      maxX = Math.max(maxX, lane.frame.right);
      maxY = Math.max(maxY, lane.frame.bottom);
    } else {
      for (const n of lane.nodes) {
        minX = Math.min(minX, n.left);
        minY = Math.min(minY, n.top);
        maxX = Math.max(maxX, n.right);
        maxY = Math.max(maxY, n.bottom);
      }
      for (const e of lane.edges) {
        for (const p of e.points) {
          minX = Math.min(minX, p.x - 24);
          minY = Math.min(minY, p.y - 24);
          maxX = Math.max(maxX, p.x + 24);
          maxY = Math.max(maxY, p.y + 24);
        }
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 640;
    maxY = 400;
  }

  const vbX = Math.floor(minX - margin);
  const vbY = Math.floor(minY - margin);
  const width = Math.ceil(maxX - minX + margin * 2);
  const height = Math.ceil(maxY - minY + margin * 2);

  const bgLayer = transparent
    ? ''
    : `
      <rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="${THEME.canvasBg}" />
      <rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="url(#fg-export-dots)" />
    `;

  const defs = buildDefsMarkup({ includeDotGrid: !transparent, isExport: true });
  const scene = renderSceneMarkup(layout, {}, { isExport: true, transparent });

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="${width}" height="${height}"
     viewBox="${vbX} ${vbY} ${width} ${height}">
  ${defs}
  ${bgLayer}
  ${scene}
</svg>`;

  return { svg, width, height };
}

/**
 * Builds a standalone SVG document for a single lane (either the Main flow or an individual Subroutine).
 */
export function buildLaneStandaloneSvg(layout, laneId, { transparent = false, margin = 48 } = {}) {
  const laneLayout = layout.lanes.find((l) => l.id === laneId);
  if (!laneLayout) {
    return buildStandaloneSvg(layout, { transparent, margin });
  }
  const singleLaneLayout = {
    ...layout,
    lanes: [laneLayout],
    nodes: laneLayout.nodes,
    edges: laneLayout.edges,
  };
  return buildStandaloneSvg(singleLaneLayout, { transparent, margin });
}
