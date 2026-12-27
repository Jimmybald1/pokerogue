import * as LoggerTools from "../logger";
import { globalScene } from "#app/global-scene";
import { AbilityId } from "#enums/ability-id";
import { BattlerIndex } from "#enums/battler-index";
import { BattlerTagType } from "#enums/battler-tag-type";
import { Command } from "#enums/command";
import type { EnemyPokemon } from "#field/pokemon";
import { FieldPhase } from "#phases/field-phase";
import { PokemonMove } from "#moves/pokemon-move";

/**
 * Phase for determining an enemy AI's action for the next turn.
 * During this phase, the enemy decides whether to switch (if it has a trainer)
 * or to use a move from its moveset.
 *
 * For more information on how the Enemy AI works, see docs/enemy-ai.md
 * @see {@linkcode Pokemon.getMatchupScore}
 * @see {@linkcode EnemyPokemon.getNextMove}
 */
export class EnemyCommandPhase extends FieldPhase {
  public readonly phaseName = "EnemyCommandPhase";
  protected fieldIndex: number;
  protected skipTurn = false;
  private simulated: boolean;

  constructor(fieldIndex: number, simulated: boolean = false) {
    super();

    this.fieldIndex = fieldIndex;
    if (globalScene.currentBattle.mysteryEncounter?.skipEnemyBattleTurns) {
      this.skipTurn = true;
    }

    this.simulated = simulated;
  }

  start() {
    super.start();

    const enemyPokemon = globalScene.getEnemyField()[this.fieldIndex];
    console.log(enemyPokemon.getMoveset().map(m => m?.getName()));

    const battle = globalScene.currentBattle;

    const trainer = battle.trainer;

    if (
      battle.double
      && enemyPokemon.hasAbility(AbilityId.COMMANDER)
      && enemyPokemon.getAlly()?.getTag(BattlerTagType.COMMANDED)
    ) {
      this.skipTurn = true;
    }

    /**
     * If the enemy has a trainer, decide whether or not the enemy should switch
     * to another member in its party.
     *
     * This block compares the active enemy Pokemon's {@linkcode Pokemon.getMatchupScore | matchup score}
     * against the active player Pokemon with the enemy party's other non-fainted Pokemon. If a party
     * member's matchup score is 3x the active enemy's score (or 2x for "boss" trainers),
     * the enemy will switch to that Pokemon.
     */
    if (trainer && enemyPokemon.getMoveQueue().length === 0) {
      const opponents = enemyPokemon.getOpponents();

      if (!enemyPokemon.isTrapped()) {
        const partyMemberScores = trainer.getPartyMemberMatchupScores(enemyPokemon.trainerSlot, true);
        if (LoggerTools.logRNG) console.log("Party Member Scores", partyMemberScores);

        if (partyMemberScores.length > 0) {
          const matchupScores = opponents.map(opp => enemyPokemon.getMatchupScore(opp));
          const matchupScore = matchupScores.reduce((total, score) => (total += score), 0) / matchupScores.length;
          if (LoggerTools.logRNG) console.log("Own Matchup Score", matchupScore);

          const sortedPartyMemberScores = trainer.getSortedPartyMemberMatchupScores(partyMemberScores);

          const switchMultiplier = 1 - (battle.enemySwitchCounter ? Math.pow(0.1, 1 / battle.enemySwitchCounter) : 0);
          if (LoggerTools.logRNG) console.log("Switch Counter", battle.enemySwitchCounter);
          if (LoggerTools.logRNG) console.log("Switch Multiplier", switchMultiplier);
          if (LoggerTools.logRNG) console.log("Switch Comparison, party", sortedPartyMemberScores[0][1] * switchMultiplier, "vs, own", matchupScore * (trainer.config.isBoss ? 2 : 3));

          if (sortedPartyMemberScores[0][1] * switchMultiplier >= matchupScore * (trainer.config.isBoss ? 2 : 3)) {
            const index = trainer.getNextSummonIndex(enemyPokemon.trainerSlot, partyMemberScores);

            battle.turnCommands[this.fieldIndex + BattlerIndex.ENEMY] = {
              command: Command.POKEMON,
              cursor: index,
              args: [false],
              skip: this.skipTurn,
            };

            console.log(enemyPokemon.name + " selects:", "Switch to " + globalScene.getEnemyParty()[index].name);

            LoggerTools.enemyPlan[this.fieldIndex * 2] = "Switching out";
            LoggerTools.enemyPlan[this.fieldIndex * 2 + 1] = "→ " + globalScene.getEnemyParty()[index].name;

            enemyPokemon.flyout.setText();

            // Pathing tool function
            // dont end the phase
            if (this.simulated) {
              return;
            }

            battle.enemySwitchCounter++;

            return this.end();
          }
        }
      }
    }

    /** Select a move to use (and a target to use it against, if applicable) */
    const nextMove = enemyPokemon.getNextMove();
    const mv = new PokemonMove(nextMove.move);

    if (this.shouldTera(enemyPokemon)) {
      globalScene.currentBattle.preTurnCommands[this.fieldIndex + BattlerIndex.ENEMY] = { command: Command.TERA };
    }

    globalScene.currentBattle.turnCommands[this.fieldIndex + BattlerIndex.ENEMY] = {
    command: Command.FIGHT,
      move: nextMove,
      skip: this.skipTurn,
    };
    const targetLabels = [ "Counter", "[PLAYER L]", "[PLAYER R]", "[ENEMY L]", "[ENEMY R]" ];
    globalScene.getPlayerParty().forEach((v, i, a) => {
      if (v.isActive() && v.name) {
        targetLabels[i + 1] = v.name;
      }
    });
    globalScene.getEnemyParty().forEach((v, i, a) => {
      if (v.isActive() && v.name) {
        targetLabels[i + 3] = v.name;
      }
    });
    if (this.fieldIndex == 0) {
      targetLabels[3] = "Self";
    }
    if (this.fieldIndex == 1) {
      targetLabels[4] = "Self";
    }
    if (targetLabels[1] == targetLabels[2]) {
      targetLabels[1] += " (L)";
      targetLabels[2] += " (R)";
    }

    // Pathing tool function
    // dont end the phase
    if (this.simulated) {
      const willTera = trainer?.shouldTera(enemyPokemon);
      let playerPokemon = globalScene.getPlayerParty()[nextMove.targets[0]];
      let dmgText = LoggerTools.predictDamage(enemyPokemon, playerPokemon, mv, !!willTera, "Value");
      if (nextMove.targets.length > 1) {
        playerPokemon = globalScene.getPlayerParty()[nextMove.targets[1]];
        dmgText += " & " + LoggerTools.predictDamage(enemyPokemon, playerPokemon, mv, !!willTera, "Value");  
      }

      console.log(enemyPokemon.name + " selects:", mv.getName() + " → " + nextMove.targets.map((m) => targetLabels[m + 1]) + " | " + dmgText);
      globalScene.currentBattle.enemySwitchCounter = Math.max(globalScene.currentBattle.enemySwitchCounter - 1, 0);

      globalScene.arenaFlyout.updateFieldText();

      return;
    }

    this.end();
  }

  private shouldTera(pokemon: EnemyPokemon): boolean {
    return !!globalScene.currentBattle.trainer?.shouldTera(pokemon);
  }

  getFieldIndex(): number {
    return this.fieldIndex;
  }
}
