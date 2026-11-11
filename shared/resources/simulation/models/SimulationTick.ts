export interface ISimulationTick {
  auto_paid: number;
  expired: number;
  webhooks_attempted: number;
  /** Etapas que falharam nesta rodada (`etapa: mensagem`). As outras rodaram normalmente. */
  errors: string[];
}
