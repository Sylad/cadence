export interface PassageClos {
  every?: number;
  status?: string;
  last?: string;
  started?: string;
  passed?: { at: string; commits?: string; followups?: string[] };
}
export interface CommitDePassage { day: string; authored?: string; sha?: string }
export function commitBetweenPasses(lot: PassageClos, c: CommitDePassage): boolean;
export function commitOfPastPass(lot: PassageClos, c: CommitDePassage): boolean;
export function passeClose(lot: PassageClos | undefined, c: CommitDePassage): boolean;
