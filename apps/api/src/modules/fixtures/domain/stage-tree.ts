import { stageConfigSchema, stagePoolName, type Branch, type StageNode } from '@semp/shared';

// A StageNode with its assigned position in the tree. sequence 1 is always the tree
// root (real entrants); every other sequence is a placeholder stage fed by a branch
// on its parent's group stage.
export interface AssignedStage {
  sequence: number; // 1-based, unique across the tree
  node: StageNode;
  parentSequence: number | null; // null only for sequence 1
  producingBranch: Branch | null; // the Branch on the parent GroupStage whose childStage is this node; null for sequence 1
  branchPath: string[]; // chain of Branch.id from root - display/debug only, NOT used for label resolution
}

export interface AssignedStageTree {
  stages: AssignedStage[]; // in BFS assignment order == ascending sequence order
  bySequence: Map<number, AssignedStage>;
}

interface QueueEntry {
  node: StageNode;
  parentSequence: number | null;
  producingBranch: Branch | null;
  branchPath: string[];
}

// Assigns stage_sequence numbers breadth-first, so a group stage with N branches
// yields sibling sequences (in branch-array order) before descending into any of
// their children - e.g. a group with 2 branches -> [1: group, 2: branch0, 3: branch1],
// both children at the same depth, rather than depth-first numbering.
export function assignStageSequence(root: StageNode): AssignedStageTree {
  const stages: AssignedStage[] = [];
  let next = 1;
  const queue: QueueEntry[] = [{ node: root, parentSequence: null, producingBranch: null, branchPath: [] }];

  while (queue.length > 0) {
    const { node, parentSequence, producingBranch, branchPath } = queue.shift()!;
    const sequence = next++;
    stages.push({ sequence, node, parentSequence, producingBranch, branchPath });
    // Group stages and knockout pools branch; a plain knockout ends its line.
    {
      for (const branch of node.branches ?? []) {
        queue.push({ node: branch.childStage, parentSequence: sequence, producingBranch: branch, branchPath: [...branchPath, branch.id] });
      }
    }
  }

  return { stages, bySequence: new Map(stages.map((s) => [s.sequence, s])) };
}

/**
 * Stages whose results decide the event's placings: the root, and every stage reached
 * only through branches that start at rank 1 (the Cup). A Plate or other consolation
 * branch plays its own "Final" but must not crown a winner. Null = no stage tree, so
 * every fixture counts, as for a plain draw.
 */
export function placingStageSequences(tree: AssignedStageTree | null): Set<number> | null {
  if (!tree) return null;
  const out = new Set<number>();
  const cupLine = new Set<number>();
  for (const stage of tree.stages) {
    const parentOnLine = stage.parentSequence == null || cupLine.has(stage.parentSequence);
    if (!parentOnLine || (stage.producingBranch != null && stage.producingBranch.rankFrom !== 1)) continue;
    cupLine.add(stage.sequence);
    // Knockout pools that feed a later stage only qualify teams: their last match is no final.
    const feedsOn = stage.node.type === 'knockout' && !!stage.node.branches?.length;
    if (!feedsOn) out.add(stage.sequence);
  }
  return out;
}

/** placingStageSequences straight from a draw's stored format_config. */
export function placingStagesOf(formatConfig: unknown): Set<number> | null {
  const parsed = stageConfigSchema.safeParse(formatConfig);
  return parsed.success ? placingStageSequences(assignStageSequence(parsed.data.root)) : null;
}

/** Table names by (stage, pool) from a stored format_config, as the match names have them. */
export function poolNamesOf(formatConfig: unknown): (stage: number, pool: number | null) => string {
  const parsed = stageConfigSchema.safeParse(formatConfig);
  const tree = parsed.success ? assignStageSequence(parsed.data.root) : null;
  return (stage, pool) => {
    if (pool == null) return 'Table';
    const node = tree?.bySequence.get(stage);
    if (!node || node.parentSequence == null || node.node.type !== 'group') return stagePoolName(pool);
    return stagePoolName(pool, { name: node.producingBranch?.label, numGroups: node.node.numGroups });
  };
}

/** Whether a fixture's stage decides placings (always, for a draw with no stage tree). */
export const inPlacingStage = (stages: Set<number> | null | undefined, stageSequence: number | null | undefined): boolean =>
  !stages || stages.has(stageSequence ?? 1);

export function findStageBySequence(tree: AssignedStageTree, sequence: number): AssignedStage | undefined {
  return tree.bySequence.get(sequence);
}
