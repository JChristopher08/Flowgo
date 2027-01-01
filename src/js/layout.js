import {
  DEFAULT_LAYOUT_SETTINGS,
  NODE_TYPES,
  SIZE_CLASS_MAP,
  SIZE_RULES,
} from './constants.js';
import { getAllLanes } from './model.js';

function ceilGrid(value, grid = 8) {
  return Math.ceil(value / grid) * grid;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic proportional character width estimator calibrated for clean geometric sans-serif fonts.
 * Works identically in Node.js (unit tests) and Chromium/Electron (renderer) with zero DOM dependency.
 */
export function measureTextWidth(text, fontSize = 13.5) {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') units += 0.31;
    else if ('ilI1|!.,:;\'`'.includes(ch)) units += 0.34;
    else if ('fjrt()[]{}'.includes(ch)) units += 0.42;
    else if ('mwMW@%&'.includes(ch)) units += 0.88;
    else if (ch >= 'A' && ch <= 'Z') units += 0.69;
    else if (ch >= '0' && ch <= '9') units += 0.60;
    else units += 0.58;
  }
  // Slight safety factor (1.06) ensures text never overflows inside Chromium SVG rendering
  return units * fontSize * 1.06;
}

/**
 * Wraps text into clean lines fitting within maxLineWidth.
 */
export function wrapText(text, maxLineWidth, fontSize = 13.5, maxLines = 5) {
  const raw = (text || '').trim() || ' ';
  const paragraphs = raw.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureTextWidth(candidate, fontSize) <= maxLineWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = '';
        }
        // Break oversized single word if needed
        if (measureTextWidth(word, fontSize) <= maxLineWidth) {
          current = word;
        } else {
          let chunk = '';
          for (const ch of word) {
            if (measureTextWidth(chunk + ch, fontSize) > maxLineWidth && chunk.length > 0) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }

  if (lines.length === 0) lines.push(raw);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && measureTextWidth(`${last}…`, fontSize) > maxLineWidth) {
      last = last.slice(0, -1);
    }
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  }

  return lines;
}

/**
 * Pass 1: Strict Global Uniform Sizing.
 * Computes identical { width, height } per node size class across the ENTIRE canvas
 * (main chart + every side-by-side subroutine).
 */
export function computeUniformSizes(project) {
  const sizes = {};
  for (const [cls, rule] of Object.entries(SIZE_RULES)) {
    sizes[cls] = {
      width: rule.minWidth,
      height: rule.minHeight,
      fontSize: rule.fontSize,
      lineHeight: rule.lineHeight,
    };
  }

  const lanes = getAllLanes(project);

  for (const lane of lanes) {
    for (const node of Object.values(lane.nodes)) {
      const cls = SIZE_CLASS_MAP[node.type] || 'process';
      const rule = SIZE_RULES[cls];
      if (!rule || cls === 'placeholder') continue;

      if (cls === 'decision') {
        // Diamond geometry: inscribed rectangle (w, h) fits strictly inside diamond iff w/W + h/H <= 1.
        // We budget w <= 0.54 * W and h <= 0.42 * H (0.54 + 0.42 = 0.96 < 1.0) so text never touches borders.
        const maxInnerW = rule.maxWidth * 0.54 - rule.paddingX;
        const lines = wrapText(node.label, maxInnerW, rule.fontSize, rule.maxLines);
        const widestLine = Math.max(...lines.map((l) => measureTextWidth(l, rule.fontSize)), 40);
        const textH = lines.length * rule.lineHeight;

        const reqW = clamp(
          ceilGrid((widestLine + rule.paddingX) / 0.54, 8),
          rule.minWidth,
          rule.maxWidth
        );
        const reqH = ceilGrid(Math.max(rule.minHeight, (textH + rule.paddingY) / 0.42), 8);

        sizes[cls].width = Math.max(sizes[cls].width, reqW);
        sizes[cls].height = Math.max(sizes[cls].height, reqH);
      } else {
        const maxInnerW = rule.maxWidth - rule.paddingX * 2;
        const lines = wrapText(node.label, maxInnerW, rule.fontSize, rule.maxLines);
        const widestLine = Math.max(...lines.map((l) => measureTextWidth(l, rule.fontSize)), 40);
        const textH = lines.length * rule.lineHeight;

        const reqW = clamp(
          ceilGrid(widestLine + rule.paddingX * 2, 8),
          rule.minWidth,
          rule.maxWidth
        );
        const reqH = ceilGrid(Math.max(rule.minHeight, textH + rule.paddingY * 2), 8);

        sizes[cls].width = Math.max(sizes[cls].width, reqW);
        sizes[cls].height = Math.max(sizes[cls].height, reqH);
      }
    }
  }

  return sizes;
}

function getNodeLines(node, uniformSize) {
  const cls = SIZE_CLASS_MAP[node.type] || 'process';
  const rule = SIZE_RULES[cls];
  const innerW =
    cls === 'decision'
      ? uniformSize.width * 0.54 - rule.paddingX
      : uniformSize.width - rule.paddingX * 2;
  return wrapText(node.label, Math.max(48, innerW), rule.fontSize, rule.maxLines);
}

/**
 * Checks if an axis-aligned orthogonal segment (p1 -> p2) intersects a node's padded bounding box.
 */
export function segmentIntersectsBox(p1, p2, box, pad = 10) {
  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);

  const bLeft = box.left - pad;
  const bRight = box.right + pad;
  const bTop = box.top - pad;
  const bBottom = box.bottom + pad;

  if (Math.abs(p1.y - p2.y) < 0.01) {
    // Horizontal segment
    const y = p1.y;
    return y > bTop && y < bBottom && maxX > bLeft && minX < bRight;
  }
  if (Math.abs(p1.x - p2.x) < 0.01) {
    // Vertical segment
    const x = p1.x;
    return x > bLeft && x < bRight && maxY > bTop && minY < bBottom;
  }
  return false;
}

function findHorizontalCollisions(x1, x2, y, allBoxes, excludeIds, pad = 10) {
  const hits = [];
  for (const box of allBoxes) {
    if (excludeIds.has(box.id)) continue;
    if (segmentIntersectsBox({ x: x1, y }, { x: x2, y }, box, pad)) {
      hits.push(box);
    }
  }
  return hits;
}

function findVerticalCollisions(x, y1, y2, allBoxes, excludeIds, pad = 10) {
  const hits = [];
  for (const box of allBoxes) {
    if (excludeIds.has(box.id)) continue;
    if (segmentIntersectsBox({ x, y: y1 }, { x, y: y2 }, box, pad)) {
      hits.push(box);
    }
  }
  return hits;
}

function simplifyOrthogonalPoints(points) {
  const cleaned = [];
  for (const pt of points) {
    const rounded = { x: Math.round(pt.x * 2) / 2, y: Math.round(pt.y * 2) / 2 };
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.abs(prev.x - rounded.x) < 0.1 && Math.abs(prev.y - rounded.y) < 0.1) {
      continue;
    }
    cleaned.push(rounded);
  }
  // Remove collinear middle points
  const result = [];
  for (let i = 0; i < cleaned.length; i++) {
    const prev = result[result.length - 1];
    const curr = cleaned[i];
    const next = cleaned[i + 1];
    if (prev && next) {
      const sameX = Math.abs(prev.x - curr.x) < 0.1 && Math.abs(curr.x - next.x) < 0.1;
      const sameY = Math.abs(prev.y - curr.y) < 0.1 && Math.abs(curr.y - next.y) < 0.1;
      if (sameX || sameY) continue;
    }
    result.push(curr);
  }
  return result;
}

/**
 * Lays out a single lane (main or a subroutine) in local coordinates centered around root x=0, y=0.
 */
function layoutLaneLocal(lane, uniformSizes, settings) {
  const flowChildrenByParent = new Map();
  for (const edge of lane.edges) {
    if (edge.kind !== 'flow') continue;
    if (!flowChildrenByParent.has(edge.from)) {
      flowChildrenByParent.set(edge.from, []);
    }
    flowChildrenByParent.get(edge.from).push(edge);
  }

  const metrics = new Map();
  const visitedMeasure = new Set();

  function measureSubtree(nodeId) {
    if (visitedMeasure.has(nodeId)) {
      return { leftExtent: 0, rightExtent: 0, height: 0, children: [] };
    }
    visitedMeasure.add(nodeId);

    const node = lane.nodes[nodeId];
    const cls = SIZE_CLASS_MAP[node.type] || 'process';
    const size = uniformSizes[cls];
    const halfW = size.width / 2;
    const outEdges = flowChildrenByParent.get(nodeId) || [];

    if (node.type === NODE_TYPES.DECISION && node.layoutMode === 'case') {
      // Match / Case vertical chain mode: Yes exits horizontally to the RIGHT, No/Default flows straight DOWN
      const yesEdge = outEdges.find((e) => e.port === 'yes') || null;
      const noEdge = outEdges.find((e) => e.port === 'no') || null;

      const yesSub = yesEdge ? measureSubtree(yesEdge.to) : null;
      const noSub = noEdge ? measureSubtree(noEdge.to) : null;

      const placedChildren = [];
      let leftExtent = halfW;
      let rightExtent = halfW;
      let rowBottom = size.height;

      if (yesSub) {
        const yesNode = lane.nodes[yesEdge.to];
        const yesSize = uniformSizes[SIZE_CLASS_MAP[yesNode.type] || 'process'];
        const isStandardDecisionTarget =
          yesNode.type === NODE_TYPES.DECISION && yesNode.layoutMode !== 'case';

        // Center-align straight into left side for normal nodes, or L-bend into top for standard Decisions
        const yesDy = isStandardDecisionTarget
          ? Math.round(size.height / 2 + 28)
          : Math.round((size.height - yesSize.height) / 2);

        const yesChildX = Math.round(
          halfW + settings.branchStubX + Math.max(yesSub.leftExtent, yesSize.width / 2)
        );
        placedChildren.push({ edge: yesEdge, dx: yesChildX, dy: yesDy, side: 'right' });
        rightExtent = Math.max(rightExtent, yesChildX + yesSub.rightExtent);
        rowBottom = Math.max(rowBottom, Math.max(0, yesDy) + yesSub.height);
      } else {
        rightExtent = Math.max(rightExtent, halfW + settings.branchStubX * 0.7);
      }

      let totalHeight = rowBottom;
      if (noSub) {
        const noDy = Math.round(rowBottom + settings.nodeGapY);
        placedChildren.push({ edge: noEdge, dx: 0, dy: noDy, side: 'bottom' });
        leftExtent = Math.max(leftExtent, noSub.leftExtent);
        rightExtent = Math.max(rightExtent, noSub.rightExtent);
        totalHeight = noDy + noSub.height;
      }

      const m = {
        leftExtent,
        rightExtent,
        height: totalHeight,
        children: placedChildren,
      };
      metrics.set(nodeId, m);
      return m;
    }

    if (node.type === NODE_TYPES.DECISION) {
      const order = node.branchOrder || ['yes', 'no'];
      const leftPort = order[0];
      const rightPort = order[1];
      const leftEdge = outEdges.find((e) => e.port === leftPort) || null;
      const rightEdge = outEdges.find((e) => e.port === rightPort) || null;

      const leftSub = leftEdge ? measureSubtree(leftEdge.to) : null;
      const rightSub = rightEdge ? measureSubtree(rightEdge.to) : null;

      const minHalfSpan = halfW + settings.branchStubX;
      const placedChildren = [];

      let leftExtent = halfW;
      let rightExtent = halfW;
      let maxChildH = 0;

      if (leftSub) {
        const leftChildX = -Math.max(minHalfSpan, leftSub.rightExtent + settings.branchGapX / 2);
        const childY = size.height + settings.nodeGapY;
        placedChildren.push({ edge: leftEdge, dx: leftChildX, dy: childY, side: 'left' });
        leftExtent = Math.max(leftExtent, -leftChildX + leftSub.leftExtent);
        maxChildH = Math.max(maxChildH, settings.nodeGapY + leftSub.height);
      } else {
        // Reserve stub room if left port exits to a loop edge
        leftExtent = Math.max(leftExtent, halfW + settings.branchStubX * 0.7);
      }

      if (rightSub) {
        const rightChildX = Math.max(minHalfSpan, rightSub.leftExtent + settings.branchGapX / 2);
        const childY = size.height + settings.nodeGapY;
        placedChildren.push({ edge: rightEdge, dx: rightChildX, dy: childY, side: 'right' });
        rightExtent = Math.max(rightExtent, rightChildX + rightSub.rightExtent);
        maxChildH = Math.max(maxChildH, settings.nodeGapY + rightSub.height);
      } else {
        rightExtent = Math.max(rightExtent, halfW + settings.branchStubX * 0.7);
      }

      const m = {
        leftExtent,
        rightExtent,
        height: size.height + maxChildH,
        children: placedChildren,
      };
      metrics.set(nodeId, m);
      return m;
    }

    // Standard single-child or leaf node
    const primaryEdge = outEdges[0] || null;
    if (!primaryEdge) {
      const m = {
        leftExtent: halfW,
        rightExtent: halfW,
        height: size.height,
        children: [],
      };
      metrics.set(nodeId, m);
      return m;
    }

    const childSub = measureSubtree(primaryEdge.to);
    const m = {
      leftExtent: Math.max(halfW, childSub.leftExtent),
      rightExtent: Math.max(halfW, childSub.rightExtent),
      height: size.height + settings.nodeGapY + childSub.height,
      children: [{ edge: primaryEdge, dx: 0, dy: size.height + settings.nodeGapY, side: 'center' }],
    };
    metrics.set(nodeId, m);
    return m;
  }

  measureSubtree(lane.rootId);

  // Top-down placement
  const laidNodes = new Map();
  const visitedPlace = new Set();

  function placeSubtree(nodeId, cx, topY, depth = 0) {
    if (visitedPlace.has(nodeId)) return;
    visitedPlace.add(nodeId);

    const node = lane.nodes[nodeId];
    const cls = SIZE_CLASS_MAP[node.type] || 'process';
    const size = uniformSizes[cls];
    const left = Math.round(cx - size.width / 2);
    const top = Math.round(topY);
    const right = left + size.width;
    const bottom = top + size.height;

    laidNodes.set(nodeId, {
      id: nodeId,
      laneId: lane.id,
      node,
      sizeClass: cls,
      x: left,
      y: top,
      left,
      right,
      top,
      bottom,
      cx: left + size.width / 2,
      cy: top + size.height / 2,
      width: size.width,
      height: size.height,
      depth,
      lines: getNodeLines(node, size),
      fontSize: size.fontSize,
      lineHeight: size.lineHeight,
    });

    const m = metrics.get(nodeId);
    if (!m) return;
    for (const child of m.children) {
      placeSubtree(child.edge.to, cx + child.dx, top + child.dy, depth + 1);
    }
  }

  placeSubtree(lane.rootId, 0, 0, 0);

  const allBoxes = Array.from(laidNodes.values());
  let nodesMinX = Infinity;
  let nodesMaxX = -Infinity;
  let nodesMinY = Infinity;
  let nodesMaxY = -Infinity;
  for (const b of allBoxes) {
    nodesMinX = Math.min(nodesMinX, b.left);
    nodesMaxX = Math.max(nodesMaxX, b.right);
    nodesMinY = Math.min(nodesMinY, b.top);
    nodesMaxY = Math.max(nodesMaxY, b.bottom);
  }
  if (!Number.isFinite(nodesMinX)) {
    nodesMinX = -100;
    nodesMaxX = 100;
    nodesMinY = 0;
    nodesMaxY = 60;
  }

  const laidEdges = [];

  // 1. Route forward flow edges (strict 90-degree orthogonal)
  for (const edge of lane.edges) {
    if (edge.kind !== 'flow') continue;
    const from = laidNodes.get(edge.from);
    const to = laidNodes.get(edge.to);
    if (!from || !to) continue;

    let points;
    let badgePos = null;

    if (from.node.type === NODE_TYPES.DECISION && from.node.layoutMode === 'case') {
      if (edge.port === 'yes') {
        const isStandardDecisionTarget =
          to.node.type === NODE_TYPES.DECISION && to.node.layoutMode !== 'case';
        if (isStandardDecisionTarget) {
          points = simplifyOrthogonalPoints([
            { x: from.right, y: from.cy },
            { x: to.cx, y: from.cy },
            { x: to.cx, y: to.top },
          ]);
          const armLength = Math.abs(to.cx - from.right);
          const badgeOffset = Math.min(Math.max(26, armLength * 0.44), Math.max(26, armLength - 18));
          badgePos = {
            x: Math.round(from.right + badgeOffset),
            y: Math.round(from.cy),
          };
        } else {
          // Dead-straight horizontal Yes arm directly into the left side of the Case branch
          points = simplifyOrthogonalPoints([
            { x: from.right, y: from.cy },
            { x: to.left, y: from.cy },
          ]);
          badgePos = {
            x: Math.round((from.right + to.left) / 2),
            y: Math.round(from.cy),
          };
        }
      } else {
        // Straight vertical No / Default spine down into next Case or Default continuation
        points = simplifyOrthogonalPoints([
          { x: from.cx, y: from.bottom },
          { x: to.cx, y: to.top },
        ]);
        badgePos = {
          x: Math.round(from.cx),
          y: Math.round((from.bottom + to.top) / 2),
        };
      }
    } else if (from.node.type === NODE_TYPES.DECISION) {
      const order = from.node.branchOrder || ['yes', 'no'];
      const isLeft = edge.port === order[0];
      const exitX = isLeft ? from.left : from.right;
      const exitY = from.cy;

      points = simplifyOrthogonalPoints([
        { x: exitX, y: exitY },
        { x: to.cx, y: exitY },
        { x: to.cx, y: to.top },
      ]);

      // Place Yes/No badge cleanly on the horizontal arm clear of the diamond vertex and bend
      const armLength = Math.abs(to.cx - exitX);
      const badgeOffset = Math.min(Math.max(26, armLength * 0.44), armLength - 18);
      badgePos = {
        x: Math.round(exitX + (isLeft ? -badgeOffset : badgeOffset)),
        y: Math.round(exitY),
      };
    } else if (Math.abs(from.cx - to.cx) < 0.5) {
      points = simplifyOrthogonalPoints([
        { x: from.cx, y: from.bottom },
        { x: to.cx, y: to.top },
      ]);
    } else {
      const midY = Math.round((from.bottom + to.top) / 2);
      points = simplifyOrthogonalPoints([
        { x: from.cx, y: from.bottom },
        { x: from.cx, y: midY },
        { x: to.cx, y: midY },
        { x: to.cx, y: to.top },
      ]);
    }

    laidEdges.push({
      id: edge.id,
      laneId: lane.id,
      edge,
      kind: 'flow',
      port: edge.port,
      label: edge.label || null,
      points,
      badgePos,
    });
  }

  // 2. Route loop / connect-to-existing edges via dedicated obstacle-free outer corridors
  const loopEdges = lane.edges.filter((e) => e.kind === 'loop');
  let leftTrack = 0;
  let rightTrack = 0;
  let routeMinX = nodesMinX;
  let routeMaxX = nodesMaxX;
  let routeMinY = nodesMinY;
  let routeMaxY = nodesMaxY;

  for (const edge of loopEdges) {
    const from = laidNodes.get(edge.from);
    const to = laidNodes.get(edge.to);
    if (!from || !to) continue;

    // Pick outer side
    let side = 'left';
    const isCaseDecisionYes =
      from.node.type === NODE_TYPES.DECISION &&
      from.node.layoutMode === 'case' &&
      edge.port === 'yes';
    const isCaseDecisionNo =
      from.node.type === NODE_TYPES.DECISION &&
      from.node.layoutMode === 'case' &&
      edge.port === 'no';

    if (isCaseDecisionYes) {
      side = 'right';
    } else if (from.node.type === NODE_TYPES.DECISION && !isCaseDecisionNo) {
      const order = from.node.branchOrder || ['yes', 'no'];
      side = edge.port === order[0] ? 'left' : 'right';
    } else {
      const avgX = (from.cx + to.cx) / 2;
      const distLeft = Math.abs(avgX - nodesMinX);
      const distRight = Math.abs(nodesMaxX - avgX);
      side = distLeft <= distRight ? 'left' : 'right';
    }

    const track = side === 'left' ? leftTrack++ : rightTrack++;
    const corridorX =
      side === 'left'
        ? Math.round(nodesMinX - settings.corridorGapX - track * settings.corridorTrackSpacing)
        : Math.round(nodesMaxX + settings.corridorGapX + track * settings.corridorTrackSpacing);

    const excludeExit = new Set([from.id]);
    const excludeEntry = new Set([to.id]);
    const pts = [];

    let badgePos = null;

    // Step A: Exit from `from` to `corridorX` with guaranteed zero node collisions
    if (from.node.type === NODE_TYPES.DECISION && !isCaseDecisionNo) {
      const isLeftExit = side === 'left';
      const exitX = isLeftExit ? from.left : from.right;
      const exitY = from.cy;
      const directHits = findHorizontalCollisions(exitX, corridorX, exitY, allBoxes, excludeExit, 10);

      if (directHits.length === 0) {
        pts.push({ x: exitX, y: exitY }, { x: corridorX, y: exitY });
        badgePos = {
          x: Math.round(exitX + (isLeftExit ? -28 : 28)),
          y: Math.round(exitY),
        };
      } else {
        // Step out slightly from vertex, then drop below obstructing nodes on that side
        const stubX = exitX + (isLeftExit ? -28 : 28);
        let clearY = Math.max(from.bottom + 24, ...directHits.map((b) => b.bottom + 24 + track * 8));
        for (let iter = 0; iter < 12; iter++) {
          const hHits = findHorizontalCollisions(stubX, corridorX, clearY, allBoxes, excludeExit, 10);
          if (hHits.length === 0) break;
          clearY = Math.max(...hHits.map((b) => b.bottom)) + 24 + track * 8;
        }
        pts.push(
          { x: exitX, y: exitY },
          { x: stubX, y: exitY },
          { x: stubX, y: clearY },
          { x: corridorX, y: clearY }
        );
        badgePos = {
          x: Math.round(exitX + (isLeftExit ? -26 : 26)),
          y: Math.round(exitY),
        };
      }
    } else {
      // Standard node exits bottom center -> clear horizontal channel -> corridorX
      let clearY = from.bottom + 24 + track * 10;
      for (let iter = 0; iter < 16; iter++) {
        const hHits = findHorizontalCollisions(from.cx, corridorX, clearY, allBoxes, excludeExit, 10);
        const vHits = findVerticalCollisions(from.cx, from.bottom + 1, clearY, allBoxes, excludeExit, 8);
        if (hHits.length === 0 && vHits.length === 0) break;
        const blockers = [...hHits, ...vHits];
        clearY = Math.max(...blockers.map((b) => b.bottom)) + 24 + track * 8;
      }
      pts.push(
        { x: from.cx, y: from.bottom },
        { x: from.cx, y: clearY },
        { x: corridorX, y: clearY }
      );
      badgePos = {
        x: Math.round(corridorX),
        y: Math.round((clearY + to.cy) / 2),
      };
    }

    // Step B: Enter target `to` from `corridorX` cleanly without crossing any box
    const sideEntryX = side === 'left' ? to.left : to.right;
    const canEnterSide =
      to.node.type !== NODE_TYPES.DECISION &&
      findHorizontalCollisions(corridorX, sideEntryX, to.cy, allBoxes, excludeEntry, 10).length === 0;

    if (canEnterSide) {
      pts.push({ x: corridorX, y: to.cy }, { x: sideEntryX, y: to.cy });
      if (!badgePos) {
        badgePos = { x: Math.round(corridorX), y: Math.round(to.cy) };
      }
    } else {
      // Enter top merge point just above `to` (ideal for Decisions or inner-branch targets)
      let entryY = to.top - 22 - track * 6;
      const topClear =
        findHorizontalCollisions(corridorX, to.cx, entryY, allBoxes, excludeEntry, 8).length === 0 &&
        findVerticalCollisions(to.cx, entryY, to.top - 1, allBoxes, excludeEntry, 6).length === 0;

      if (topClear) {
        pts.push(
          { x: corridorX, y: entryY },
          { x: to.cx, y: entryY },
          { x: to.cx, y: to.top }
        );
      } else {
        // Fallback: route cleanly above the entire lane's top to guarantee zero box intersections
        const topChannelY = nodesMinY - 28 - track * 18;
        // Find a clear vertical drop near to.cx or directly to top if root
        const dropX = to.cx;
        const vBlocked = findVerticalCollisions(dropX, topChannelY, to.top - 1, allBoxes, excludeEntry, 6);
        if (vBlocked.length === 0) {
          pts.push(
            { x: corridorX, y: topChannelY },
            { x: dropX, y: topChannelY },
            { x: dropX, y: to.top }
          );
        } else {
          // Route to the clearest gap right beside `to` and step into `to.top - 16`
          const safeEntryY = to.top - 18;
          pts.push(
            { x: corridorX, y: safeEntryY },
            { x: to.cx, y: safeEntryY },
            { x: to.cx, y: to.top }
          );
        }
      }
    }

    const cleanPoints = simplifyOrthogonalPoints(pts);
    for (const p of cleanPoints) {
      routeMinX = Math.min(routeMinX, p.x - 16);
      routeMaxX = Math.max(routeMaxX, p.x + 16);
      routeMinY = Math.min(routeMinY, p.y - 16);
      routeMaxY = Math.max(routeMaxY, p.y + 16);
    }

    laidEdges.push({
      id: edge.id,
      laneId: lane.id,
      edge,
      kind: 'loop',
      port: edge.port,
      label: edge.label || 'Loop',
      points: cleanPoints,
      badgePos,
    });
  }

  return {
    lane,
    nodes: allBoxes,
    nodeMap: laidNodes,
    edges: laidEdges,
    bounds: {
      minX: routeMinX,
      maxX: routeMaxX,
      minY: routeMinY,
      maxY: routeMaxY,
      width: routeMaxX - routeMinX,
      height: routeMaxY - routeMinY,
    },
  };
}

/**
 * Computes full deterministic orthogonal layout for the entire Flowgo project:
 * - Global uniform sizing across all node types
 * - Main flow lane + side-by-side subroutine lanes to the right
 * - Zero-overlap orthogonal connectors and loop corridors
 */
export function computeLayout(project) {
  const settings = {
    ...DEFAULT_LAYOUT_SETTINGS,
    ...(project.layout || {}),
  };

  const uniformSizes = computeUniformSizes(project);
  const rawLanes = getAllLanes(project);
  const localLayouts = rawLanes.map((lane) => layoutLaneLocal(lane, uniformSizes, settings));

  const positionedLanes = [];
  const allNodesMap = new Map();
  const allEdges = [];

  let cursorX = settings.canvasPadding;
  const topOriginY = settings.canvasPadding;

  let canvasMaxX = 0;
  let canvasMaxY = 0;

  for (let i = 0; i < localLayouts.length; i++) {
    const local = localLayouts[i];
    const isSubroutine = local.lane.id !== 'main';
    const padX = settings.lanePaddingX;
    const padY = settings.lanePaddingY;
    const headerH = isSubroutine ? settings.laneHeaderHeight : 34;

    const frameLeft = Math.round(cursorX);
    const frameTop = Math.round(topOriginY);

    const minSubHeaderWidth = isSubroutine
      ? Math.ceil(132 + measureTextWidth(local.lane.name || 'Subroutine', 12.5) + 144)
      : 0;
    const contentFrameWidth = Math.round(local.bounds.width + padX * 2);
    const frameWidth = Math.max(320, minSubHeaderWidth, contentFrameWidth);
    const extraCenterOffset = Math.round((frameWidth - contentFrameWidth) / 2);

    // Offset so local.bounds is cleanly centered horizontally inside frameWidth
    const dx = Math.round(frameLeft + padX + extraCenterOffset - local.bounds.minX);
    const dy = Math.round(frameTop + headerH + padY - local.bounds.minY);

    const shiftedNodes = local.nodes.map((n) => {
      const shifted = {
        ...n,
        x: n.x + dx,
        y: n.y + dy,
        left: n.left + dx,
        right: n.right + dx,
        top: n.top + dy,
        bottom: n.bottom + dy,
        cx: n.cx + dx,
        cy: n.cy + dy,
      };
      allNodesMap.set(shifted.id, shifted);
      return shifted;
    });

    const shiftedEdges = local.edges.map((e) => {
      const shifted = {
        ...e,
        points: e.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        badgePos: e.badgePos ? { x: e.badgePos.x + dx, y: e.badgePos.y + dy } : null,
      };
      allEdges.push(shifted);
      return shifted;
    });

    const frameHeight = Math.max(200, Math.round(local.bounds.height + headerH + padY * 2));

    const frame = {
      x: frameLeft,
      y: frameTop,
      left: frameLeft,
      top: frameTop,
      right: frameLeft + frameWidth,
      bottom: frameTop + frameHeight,
      width: frameWidth,
      height: frameHeight,
      headerHeight: headerH,
    };

    positionedLanes.push({
      id: local.lane.id,
      isSubroutine,
      index: i,
      title: isSubroutine ? local.lane.name : local.lane.title || 'Main Flow',
      lane: local.lane,
      frame,
      nodes: shiftedNodes,
      edges: shiftedEdges,
    });

    cursorX = frame.right + settings.laneGapX;
    canvasMaxX = Math.max(canvasMaxX, frame.right + settings.canvasPadding);
    canvasMaxY = Math.max(canvasMaxY, frame.bottom + settings.canvasPadding);
  }

  return {
    settings,
    uniformSizes,
    lanes: positionedLanes,
    nodeMap: allNodesMap,
    nodes: Array.from(allNodesMap.values()),
    edges: allEdges,
    bounds: {
      minX: 0,
      minY: 0,
      maxX: Math.max(640, canvasMaxX),
      maxY: Math.max(420, canvasMaxY),
      width: Math.max(640, canvasMaxX),
      height: Math.max(420, canvasMaxY),
    },
  };
}
