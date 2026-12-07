export type OracleOdds = 'unlikely' | 'even' | 'likely';

export interface OracleResult {
  question: string;
  odds: OracleOdds;
  faces: number[];
  kept: number;
  answer: 'no' | 'twist' | 'yes';
  turnabout: boolean;
  extreme: boolean;
}
