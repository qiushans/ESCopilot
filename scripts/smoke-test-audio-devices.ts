import { startAudioSidecar, SidecarSkipError } from "./audio-sidecar-client";

async function main(): Promise<void> {
  const client = await startAudioSidecar();
  try {
    client.send({ cmd: "list-devices" });
    const event = await client.waitFor((item): item is { type: "device-list"; devices: Array<{ id: string; name: string; kind: string }> } => item.type === "device-list", 10000);
    console.log("audio devices");
    console.log(JSON.stringify(event.devices, null, 2));
  } finally {
    await client.shutdown();
  }
}

main().catch((err) => {
  if (err instanceof SidecarSkipError) {
    console.log(err.message);
    process.exit(err.exitCode);
  }
  console.error(err);
  process.exit(1);
});
