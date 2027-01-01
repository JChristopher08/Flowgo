import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { NODE_TYPES, SIZE_CLASS_MAP, THEME } from '../src/js/constants.js';
import { computeLayout, segmentIntersectsBox } from '../src/js/layout.js';
import {
  HistoryManager,
  addNode,
  appendCasesToMatchCase,
  connectLoopEdge,
  convertDecisionToMatchCase,
  createNewProject,
  deleteNode,
  getMatchCaseChainInfo,
  getOutgoingEdgeByPort,
  parseFlowProject,
  reorderLinearNode,
  serializeFlowProject,
  swapDecisionBranches,
  updateNodeLabel,
} from '../src/js/model.js';
import { buildLaneStandaloneSvg, buildStandaloneSvg } from '../src/js/renderer.js';
import { crc32, createZipBytes } from '../src/js/zip.js';

function boxesOverlap(a, b, margin = 0) {
  return (
    a.left < b.right + margin &&
    a.right + margin > b.left &&
    a.top < b.bottom + margin &&
    a.bottom + margin > b.top
  );
}

test('pre-seeded Start state initializes cleanly', () => {
  const proj = createNewProject('Test Flow');
  assert.equal(proj.format, 'flowgo');
  assert.equal(proj.main.rootId, 'n_start');
  assert.equal(proj.main.nodes.n_start.type, NODE_TYPES.START);
  assert.equal(proj.main.nodes.n_start.label, 'Start');
  assert.equal(proj.subroutines.length, 0);

  const layout = computeLayout(proj);
  assert.equal(layout.nodes.length, 1);
  assert.equal(layout.lanes.length, 1);
});

test('Decision spawns pre-wired Yes and No placeholder branches that replace cleanly', () => {
  let proj = createNewProject('Decision Flow');
  const dec = addNode(proj, proj.main.rootId, NODE_TYPES.DECISION, { label: 'Authenticated?' });
  proj = dec.project;

  const yesEdge = getOutgoingEdgeByPort(proj.main, dec.createdNodeId, 'yes');
  const noEdge = getOutgoingEdgeByPort(proj.main, dec.createdNodeId, 'no');
  assert.ok(yesEdge && noEdge, 'Decision must have both Yes and No outgoing edges');
  assert.equal(proj.main.nodes[yesEdge.to].type, NODE_TYPES.PLACEHOLDER);
  assert.equal(proj.main.nodes[noEdge.to].type, NODE_TYPES.PLACEHOLDER);

  // Replace Yes placeholder with Process
  const p = addNode(proj, yesEdge.to, NODE_TYPES.PROCESS, { label: 'Load Dashboard' });
  proj = p.project;
  assert.equal(proj.main.nodes[yesEdge.to], undefined, 'Placeholder should be replaced');
  const updatedYes = getOutgoingEdgeByPort(proj.main, dec.createdNodeId, 'yes');
  assert.equal(updatedYes.to, p.createdNodeId);

  // Deleting the Yes Process should restore a fresh placeholder
  const del = deleteNode(proj, p.createdNodeId);
  proj = del.project;
  const restoredYes = getOutgoingEdgeByPort(proj.main, dec.createdNodeId, 'yes');
  assert.equal(proj.main.nodes[restoredYes.to].type, NODE_TYPES.PLACEHOLDER);
});

test('strict global uniform sizing across all node types and all lanes', () => {
  let proj = createNewProject('Uniform Sizing Test');
  const r1 = addNode(proj, proj.main.rootId, NODE_TYPES.PROCESS, { label: 'Go' });
  proj = r1.project;
  const r2 = addNode(proj, r1.createdNodeId, NODE_TYPES.PROCESS, {
    label: 'Validate multi-line order payload and calculate regional shipping tariff',
  });
  proj = r2.project;
  const r3 = addNode(proj, r2.createdNodeId, NODE_TYPES.IO, { label: 'Read ID' });
  proj = r3.project;
  const r4 = addNode(proj, r3.createdNodeId, NODE_TYPES.IO, {
    label: 'Stream enriched telemetry record to archival bucket',
  });
  proj = r4.project;
  const r5 = addNode(proj, r4.createdNodeId, NODE_TYPES.SUBROUTINE, { label: 'Verify Payment' });
  proj = r5.project;
  const r6 = addNode(proj, r5.createdNodeId, NODE_TYPES.DECISION, { label: 'Retry?' });
  proj = r6.project;

  // Add a second decision with longer text inside the No branch
  const noEdge = getOutgoingEdgeByPort(proj.main, r6.createdNodeId, 'no');
  const r7 = addNode(proj, noEdge.to, NODE_TYPES.DECISION, {
    label: 'Should escalate incident to on-call engineer immediately?',
  });
  proj = r7.project;

  // Add a short Process and Return inside the Subroutine lane
  const sub = proj.subroutines[0];
  const sp = addNode(proj, sub.rootId, NODE_TYPES.PROCESS, { label: 'Check' });
  proj = sp.project;
  const sr = addNode(proj, sp.createdNodeId, NODE_TYPES.END);
  proj = sr.project;
  assert.equal(proj.subroutines[0].nodes[sr.createdNodeId].label, 'Return');

  const layout = computeLayout(proj);
  const byClass = new Map();
  for (const n of layout.nodes) {
    const cls = SIZE_CLASS_MAP[n.node.type];
    if (!byClass.has(cls)) byClass.set(cls, []);
    byClass.get(cls).push(n);
  }

  for (const [cls, list] of byClass.entries()) {
    const first = list[0];
    for (const item of list) {
      assert.equal(
        item.width,
        first.width,
        `All ${cls} nodes must have identical width (${item.node.label})`
      );
      assert.equal(
        item.height,
        first.height,
        `All ${cls} nodes must have identical height (${item.node.label})`
      );
    }
  }
});

test('nested decisions, side-by-side subroutines, and loops have zero overlaps and strict orthogonal routing', () => {
  let proj = createNewProject('Complex Orthogonal Flow');
  const io = addNode(proj, proj.main.rootId, NODE_TYPES.IO, { label: 'Receive Request' });
  proj = io.project;
  const subCall = addNode(proj, io.createdNodeId, NODE_TYPES.SUBROUTINE, { label: 'Auth Token' });
  proj = subCall.project;
  const dec1 = addNode(proj, subCall.createdNodeId, NODE_TYPES.DECISION, { label: 'Valid Token?' });
  proj = dec1.project;

  const y1 = getOutgoingEdgeByPort(proj.main, dec1.createdNodeId, 'yes');
  const n1 = getOutgoingEdgeByPort(proj.main, dec1.createdNodeId, 'no');

  const procYes = addNode(proj, y1.to, NODE_TYPES.PROCESS, { label: 'Execute Handler' });
  proj = procYes.project;
  const dec2 = addNode(proj, procYes.createdNodeId, NODE_TYPES.DECISION, { label: 'Cache Hit?' });
  proj = dec2.project;

  const y2 = getOutgoingEdgeByPort(proj.main, dec2.createdNodeId, 'yes');
  const n2 = getOutgoingEdgeByPort(proj.main, dec2.createdNodeId, 'no');
  proj = addNode(proj, y2.to, NODE_TYPES.END, { label: 'End' }).project;
  const missProc = addNode(proj, n2.to, NODE_TYPES.PROCESS, { label: 'Refresh Cache' });
  proj = missProc.project;
  // Loop from Refresh Cache back up to Execute Handler
  const loop1 = connectLoopEdge(proj, missProc.createdNodeId, procYes.createdNodeId);
  assert.ok(loop1.edgeId, 'Loop edge 1 should be created');
  proj = loop1.project;

  // Loop from No branch of outer decision back to Receive Request
  const retryProc = addNode(proj, n1.to, NODE_TYPES.PROCESS, { label: 'Prompt Re-login' });
  proj = retryProc.project;
  const loop2 = connectLoopEdge(proj, retryProc.createdNodeId, io.createdNodeId);
  assert.ok(loop2.edgeId, 'Loop edge 2 should be created');
  proj = loop2.project;

  // Populate subroutine lane
  const subLane = proj.subroutines[0];
  const s1 = addNode(proj, subLane.rootId, NODE_TYPES.PROCESS, { label: 'Verify JWT Signature' });
  proj = s1.project;
  const s2 = addNode(proj, s1.createdNodeId, NODE_TYPES.END);
  proj = s2.project;

  const layout = computeLayout(proj);

  // 1. Subroutine lane is positioned cleanly to the right of Main lane
  assert.equal(layout.lanes.length, 2);
  const [mainLayout, subLayout] = layout.lanes;
  assert.ok(
    subLayout.frame.left >= mainLayout.frame.right + proj.layout.laneGapX - 1,
    'Subroutine lane must sit to the right of Main lane with generous spacing'
  );

  // 2. Zero overlapping node boxes anywhere on the canvas
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      assert.equal(
        boxesOverlap(layout.nodes[i], layout.nodes[j], 4),
        false,
        `Nodes "${layout.nodes[i].node.label}" and "${layout.nodes[j].node.label}" must not overlap`
      );
    }
  }

  // 3. Every connector segment is strictly orthogonal (90 degrees) and never crosses non-endpoint nodes
  for (const laneLayout of layout.lanes) {
    for (const edge of laneLayout.edges) {
      assert.ok(edge.points.length >= 2);
      for (let k = 0; k < edge.points.length - 1; k++) {
        const p1 = edge.points[k];
        const p2 = edge.points[k + 1];
        const isHoriz = Math.abs(p1.y - p2.y) < 0.01;
        const isVert = Math.abs(p1.x - p2.x) < 0.01;
        assert.ok(
          isHoriz || isVert,
          `Edge ${edge.id} segment ${k} must be strictly orthogonal`
        );

        for (const box of laneLayout.nodes) {
          if (box.id === edge.edge.from || box.id === edge.edge.to) continue;
          assert.equal(
            segmentIntersectsBox(p1, p2, box, 2),
            false,
            `Edge ${edge.id} must not cross node "${box.node.label}"`
          );
        }
      }
    }
  }
});

test('subroutine rename sync, reordering, branch swap, history undo/redo, and .flow roundtrip', () => {
  const history = new HistoryManager(createNewProject('Order Pipeline'));

  let res = addNode(history.present, 'n_start', NODE_TYPES.PROCESS, { label: 'Step A' });
  history.commit(res.project);
  const stepA = res.createdNodeId;

  res = addNode(history.present, stepA, NODE_TYPES.PROCESS, { label: 'Step B' });
  history.commit(res.project);
  const stepB = res.createdNodeId;

  // Reorder Step B up above Step A
  const reordered = reorderLinearNode(history.present, stepB, 'up');
  history.commit(reordered);
  const firstOut = getOutgoingEdgeByPort(history.present.main, 'n_start', 'out');
  assert.equal(firstOut.to, stepB);

  // Add subroutine & rename it -> syncs Subroutine Start label
  res = addNode(history.present, stepA, NODE_TYPES.SUBROUTINE, { label: 'Charge Card' });
  history.commit(res.project);
  const subCallId = res.createdNodeId;
  const subId = res.createdSubroutineId;

  const renamed = updateNodeLabel(history.present, subCallId, 'Capture Payment');
  history.commit(renamed);
  const sub = history.present.subroutines.find((s) => s.id === subId);
  assert.equal(sub.name, 'Capture Payment');
  assert.equal(sub.nodes[sub.rootId].label, 'Subroutine Start: Capture Payment');

  // Add Decision and swap Yes / No branches
  res = addNode(history.present, subCallId, NODE_TYPES.DECISION, { label: 'Paid?' });
  history.commit(res.project);
  const swapped = swapDecisionBranches(history.present, res.createdNodeId);
  history.commit(swapped);
  assert.deepEqual(history.present.main.nodes[res.createdNodeId].branchOrder, ['no', 'yes']);

  // Undo & Redo
  assert.ok(history.canUndo());
  history.undo();
  assert.deepEqual(history.present.main.nodes[res.createdNodeId].branchOrder, ['yes', 'no']);
  history.redo();
  assert.deepEqual(history.present.main.nodes[res.createdNodeId].branchOrder, ['no', 'yes']);

  // .flow JSON serialization & parsing round-trip
  const serialized = serializeFlowProject(history.present);
  const parsed = parseFlowProject(serialized);
  assert.equal(parsed.metadata.title, 'Order Pipeline');
  assert.equal(parsed.subroutines.length, 1);
  assert.equal(parsed.subroutines[0].name, 'Capture Payment');

  // Standalone SVG export includes Everblack background or transparent option
  const layout = computeLayout(parsed);
  const solidSvg = buildStandaloneSvg(layout, { transparent: false });
  assert.ok(solidSvg.svg.includes(THEME.canvasBg));
  assert.ok(solidSvg.svg.includes('Subroutine Start:'));
  assert.ok(solidSvg.svg.includes('Capture Payment'));

  const transparentSvg = buildStandaloneSvg(layout, { transparent: true });
  assert.ok(!transparentSvg.svg.includes(`fill="${THEME.canvasBg}"`));
});

test('bundled example order-fulfillment.flow parses and lays out with zero overlaps', () => {
  const samplePath = path.resolve('examples/order-fulfillment.flow');
  const raw = fs.readFileSync(samplePath, 'utf8');
  const proj = parseFlowProject(raw);
  const layout = computeLayout(proj);

  assert.equal(layout.lanes.length, 2);
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      assert.equal(boxesOverlap(layout.nodes[i], layout.nodes[j], 4), false);
    }
  }
  for (const laneLayout of layout.lanes) {
    for (const edge of laneLayout.edges) {
      for (let k = 0; k < edge.points.length - 1; k++) {
        const p1 = edge.points[k];
        const p2 = edge.points[k + 1];
        assert.ok(Math.abs(p1.x - p2.x) < 0.01 || Math.abs(p1.y - p2.y) < 0.01);
        for (const box of laneLayout.nodes) {
          if (box.id === edge.edge.from || box.id === edge.edge.to) continue;
          assert.equal(segmentIntersectsBox(p1, p2, box, 2), false);
        }
      }
    }
  }
});

test('Decision converts into 5-case match chain with Yes right, No down, Default continuation, and zero overlaps', () => {
  let proj = createNewProject('Match Case Test');
  const dec = addNode(proj, proj.main.rootId, NODE_TYPES.DECISION, { label: 'Condition?' });
  proj = dec.project;

  // Put a downstream Default continuation on the initial No branch before converting
  const origNo = getOutgoingEdgeByPort(proj.main, dec.createdNodeId, 'no');
  const defProc = addNode(proj, origNo.to, NODE_TYPES.PROCESS, { label: 'Fallback Handler' });
  proj = defProc.project;

  const converted = convertDecisionToMatchCase(proj, dec.createdNodeId, 5);
  assert.equal(converted.caseCount, 5);
  assert.equal(converted.createdIds.length, 5);
  proj = converted.project;

  // Populate Case 1 Yes branch with 3 stacked steps to verify automatic vertical expansion avoids overlaps
  const case1Yes = getOutgoingEdgeByPort(proj.main, converted.createdIds[0], 'yes');
  const c1s1 = addNode(proj, case1Yes.to, NODE_TYPES.PROCESS, { label: 'Case 1 Step A' });
  proj = c1s1.project;
  const c1s2 = addNode(proj, c1s1.createdNodeId, NODE_TYPES.PROCESS, { label: 'Case 1 Step B' });
  proj = c1s2.project;
  const c1s3 = addNode(proj, c1s2.createdNodeId, NODE_TYPES.END, { label: 'End' });
  proj = c1s3.project;

  // Verify final case's No edge is labeled Default and points to Fallback Handler
  const lastCaseId = converted.createdIds[4];
  const defaultEdge = getOutgoingEdgeByPort(proj.main, lastCaseId, 'no');
  assert.equal(defaultEdge.label, 'Default');
  assert.equal(defaultEdge.to, defProc.createdNodeId);

  const layout = computeLayout(proj);
  const headLayout = layout.nodeMap.get(converted.createdIds[0]);

  // All 5 case decisions + Default continuation must sit on the exact same vertical spine
  for (const cid of converted.createdIds) {
    const nl = layout.nodeMap.get(cid);
    assert.equal(nl.cx, headLayout.cx, 'All match-case decisions must share the same vertical spine');
    const yesEdge = getOutgoingEdgeByPort(proj.main, cid, 'yes');
    const yesNode = layout.nodeMap.get(yesEdge.to);
    assert.ok(yesNode.left > nl.right, 'Yes branch must exit to the right of each case decision');
    assert.equal(yesNode.cy, nl.cy, 'First Yes step must align horizontally with its case decision');
  }
  assert.equal(layout.nodeMap.get(defProc.createdNodeId).cx, headLayout.cx);

  // Zero overlapping boxes & strict orthogonal zero-crossing edges
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      assert.equal(
        boxesOverlap(layout.nodes[i], layout.nodes[j], 4),
        false,
        `Nodes "${layout.nodes[i].node.label}" and "${layout.nodes[j].node.label}" must not overlap`
      );
    }
  }
  for (const edge of layout.edges) {
    for (let k = 0; k < edge.points.length - 1; k++) {
      const p1 = edge.points[k];
      const p2 = edge.points[k + 1];
      assert.ok(Math.abs(p1.x - p2.x) < 0.01 || Math.abs(p1.y - p2.y) < 0.01);
      for (const box of layout.nodes) {
        if (box.id === edge.edge.from || box.id === edge.edge.to) continue;
        assert.equal(segmentIntersectsBox(p1, p2, box, 2), false);
      }
    }
  }

  // Append 2 more cases to the existing 5-case chain (triggering from Case 2 in the middle of the chain)
  const appended = appendCasesToMatchCase(proj, converted.createdIds[1], 2);
  assert.equal(appended.addedCount, 2);
  assert.equal(appended.totalCases, 7);
  proj = appended.project;

  const chainInfo = getMatchCaseChainInfo(proj, converted.createdIds[0]);
  assert.equal(chainInfo.count, 7);
  assert.equal(proj.main.nodes[appended.addedIds[0]].label, 'Case 6?');
  assert.equal(proj.main.nodes[appended.addedIds[1]].label, 'Case 7?');

  // Final case (Case 7) must still preserve the Default edge to Fallback Handler
  const newDefaultEdge = getOutgoingEdgeByPort(proj.main, chainInfo.tailId, 'no');
  assert.equal(newDefaultEdge.label, 'Default');
  assert.equal(newDefaultEdge.to, defProc.createdNodeId);

  const appendedLayout = computeLayout(proj);
  for (let i = 0; i < appendedLayout.nodes.length; i++) {
    for (let j = i + 1; j < appendedLayout.nodes.length; j++) {
      assert.equal(boxesOverlap(appendedLayout.nodes[i], appendedLayout.nodes[j], 4), false);
    }
  }
});

test('per-lane standalone SVG export isolates main and subroutines and builds valid ZIP archive', () => {
  const samplePath = path.resolve('examples/order-fulfillment.flow');
  const proj = parseFlowProject(fs.readFileSync(samplePath, 'utf8'));
  const layout = computeLayout(proj);

  const mainSvg = buildLaneStandaloneSvg(layout, 'main', { transparent: false });
  assert.ok(mainSvg.svg.includes('Receive Order'), 'Main SVG must contain main flow nodes');
  assert.ok(!mainSvg.svg.includes('Run Fraud'), 'Main SVG must not contain subroutine nodes');

  const subLane = layout.lanes.find((l) => l.isSubroutine);
  const subSvg = buildLaneStandaloneSvg(layout, subLane.id, { transparent: false });
  assert.ok(subSvg.svg.includes('Run Fraud'), 'Subroutine SVG must contain subroutine nodes');
  assert.ok(!subSvg.svg.includes('Receive Order'), 'Subroutine SVG must not contain main flow nodes');

  // Verify standard CRC-32 test vector ("123456789" -> 0xcbf43926)
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);

  // Build ZIP archive with two entries and verify PKZIP signatures and entry count
  const zipBytes = createZipBytes([
    { name: '00-main-flow.png', data: new TextEncoder().encode('main-png-payload') },
    { name: '01-authorize-payment.png', data: new TextEncoder().encode('sub-png-payload') },
  ]);
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50, 'Local file header signature');
  assert.equal(view.getUint32(zipBytes.length - 22, true), 0x06054b50, 'EOCD signature');
  assert.equal(view.getUint16(zipBytes.length - 12, true), 2, 'Total entries in ZIP');
});

test('transparent export omits both canvas and subroutine lane background fills', () => {
  const samplePath = path.resolve('examples/order-fulfillment.flow');
  const proj = parseFlowProject(fs.readFileSync(samplePath, 'utf8'));
  const layout = computeLayout(proj);

  const combinedTransparent = buildStandaloneSvg(layout, { transparent: true });
  assert.ok(!combinedTransparent.svg.includes(`fill="${THEME.canvasBg}"`));
  assert.ok(!combinedTransparent.svg.includes(`fill="${THEME.laneBg}"`));

  const subLane = layout.lanes.find((l) => l.isSubroutine);
  const subTransparent = buildLaneStandaloneSvg(layout, subLane.id, { transparent: true });
  assert.ok(!subTransparent.svg.includes(`fill="${THEME.canvasBg}"`));
  assert.ok(!subTransparent.svg.includes(`fill="${THEME.laneBg}"`), 'Subroutine transparent export must not fill lane background');
  assert.ok(subTransparent.svg.includes('fill="none"'));
});
