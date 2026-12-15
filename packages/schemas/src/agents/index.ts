export * from './contracts.js';
export * from './specialists.js';
export * from './validators.js';
export * from './testers.js';
export * from './assistants.js';

import {
  A1_Discovery,
  A2_DataModel,
  A3_ApiDesigner,
  A4_UxDesigner,
  A5_Architect,
  A6_DocWriter,
  A7_UnitTests,
} from './specialists.js';
import { V1_Consistency, V2_BlockingGate } from './validators.js';
import { T1_UnitTest, T2_ApiTest, T4_AgentEval } from './testers.js';
import { C1_Copilot, C2_Titler, S1_Sources } from './assistants.js';

/** Registro de todos los contratos, indexado por id de agente. */
export const AGENT_CONTRACTS = {
  A1_DISCOVERY: A1_Discovery,
  A2_DATAMODEL: A2_DataModel,
  A3_APIDESIGNER: A3_ApiDesigner,
  A4_UXDESIGNER: A4_UxDesigner,
  A5_ARCHITECT: A5_Architect,
  A6_DOCWRITER: A6_DocWriter,
  A7_UNITTESTS: A7_UnitTests,
  V1_CONSISTENCY: V1_Consistency,
  V2_BLOCKING: V2_BlockingGate,
  T1_UNITTEST: T1_UnitTest,
  T2_APITEST: T2_ApiTest,
  T4_AGENTEVAL: T4_AgentEval,
  C1_COPILOT: C1_Copilot,
  C2_TITLER: C2_Titler,
  S1_SOURCES: S1_Sources,
} as const;
