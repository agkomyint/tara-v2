import { Composition } from "remotion";

import { FPS, Launch, TOTAL } from "./Launch";

export function Root() {
  return (
    <>
      <Composition id="Launch" component={Launch} durationInFrames={TOTAL} fps={FPS} width={1920} height={1080} />
      <Composition id="LaunchVertical" component={Launch} durationInFrames={TOTAL} fps={FPS} width={1080} height={1920} />
    </>
  );
}
