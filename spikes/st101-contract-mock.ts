// ST-101: прогон контрактных проверок на мок-адаптере.
// Запуск: npx tsx spikes/st101-contract-mock.ts
import {
  MockAgentAdapter,
  runContractChecks,
  formatCheckResults
} from '../src/main/modules/agents';

const results = await runContractChecks(new MockAgentAdapter());
console.log(formatCheckResults('MockAgentAdapter', results));
process.exit(results.every((r) => r.ok) ? 0 : 1);
