export * from './contracts.js';
export * from './specialists.js';
export * from './validators.js';

import {
  A1_Discovery,
  A2_DataModel,
  A3_ApiDesigner,
  A4_UxDesigner,
  A5_Architect,
  A6_DocWriter,
} from './specialists.js';
import { V1_Consistency, V2_BlockingGate } from './validators.js';

/** Registro de los ocho contratos, indexado por id de agente. */
export const AGENT_CONTRACTS = {
  A1_DISCOVERY: A1_Discovery,
  A2_DATAMODEL: A2_DataModel,
  A3_APIDESIGNER: A3_ApiDesigner,
  A4_UXDESIGNER: A4_UxDesigner,
  A5_ARCHITECT: A5_Architect,
  A6_DOCWRITER: A6_DocWriter,
  V1_CONSISTENCY: V1_Consistency,
  V2_BLOCKING: V2_BlockingGate,
} as const;
