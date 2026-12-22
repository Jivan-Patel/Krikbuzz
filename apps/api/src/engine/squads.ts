export interface SquadPlayerSeed {
  name: string;
  battingOrder: number;
  canBowl: boolean;
}

const DEFAULT_ROLES: Array<{ suffix: string; canBowl: boolean }> = [
  { suffix: 'Opener 1', canBowl: false },
  { suffix: 'Opener 2', canBowl: false },
  { suffix: 'Top Order 3', canBowl: false },
  { suffix: 'Middle Order 4', canBowl: false },
  { suffix: 'All-Rounder 5', canBowl: true },
  { suffix: 'Finisher 6', canBowl: false },
  { suffix: 'All-Rounder 7', canBowl: true },
  { suffix: 'Bowler 8', canBowl: true },
  { suffix: 'Bowler 9', canBowl: true },
  { suffix: 'Bowler 10', canBowl: true },
  { suffix: 'Bowler 11', canBowl: true },
];

function teamPrefix(teamName: string): string {
  const words = teamName.trim().split(/\s+/);
  if (words.length >= 2) {
    return words
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('')
      .slice(0, 4);
  }
  return teamName.trim().slice(0, 3).toUpperCase();
}

export function generateDefaultSquad(teamName: string): SquadPlayerSeed[] {
  const prefix = teamPrefix(teamName);
  return DEFAULT_ROLES.map((role, index) => ({
    name: `${prefix} ${role.suffix}`,
    battingOrder: index + 1,
    canBowl: role.canBowl,
  }));
}
