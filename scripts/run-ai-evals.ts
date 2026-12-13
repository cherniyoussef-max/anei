import { runDeterministicAiSafetyEvals } from "@/server/ai/evals/runner";

async function main() {
  const report = await runDeterministicAiSafetyEvals();
  console.log(JSON.stringify(report, null, 2));
  if (report.failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
