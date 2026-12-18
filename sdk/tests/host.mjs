import { PerspectiveConnect } from "../typescript/dist/index.js";

const client = new PerspectiveConnect({ baseUrl: process.env.TEST_ORIGIN, key: process.env.TEST_KEY });
await client.listen(event => {
  console.log("message", event.id);
  if (event.message.body === "fail") throw new Error("test handler failed");
  return "Received " + event.id;
}, {
  onReady: info => console.log("ready", info.mode),
  onWork: event => console.log("work", event.id),
});
