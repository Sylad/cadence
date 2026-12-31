export function scopeOf(subject: string): string | null;
export function subjectRefs<R>(subject: string, refsOf: (text: string) => R[]): { refs: R[]; explicit: boolean };
