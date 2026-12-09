/** Shared rotating-speaker and early-reflection signal paths. */
const ROTOR_RATE_HZ = 6.4;
const ROTOR_DELAY_S = 0.017;
const REFL_TIMES_S = [0.011, 0.019, 0.031, 0.047] as const;
const REFL_PANS = [-0.55, 0.35, -0.25, 0.65] as const;
const REFL_FEEDBACK = 0.24;

export function createRotor(c: AudioContext, trem: GainNode, out: GainNode) {
  // Rotating speaker: two delay lines whose delay times are modulated
  // in antiphase (horn sweeping past L then R), each followed by
  // antiphase amplitude modulation and a fixed stereo pan. This is the
  // classic Doppler + AM pair that defines the Leslie sound, at a
  // fraction of the cost of a physical horn model.
  const rotorIn = c.createGain();
  rotorIn.gain.value = 0;
  const rotorDelayL = c.createDelay(0.1);
  rotorDelayL.delayTime.value = ROTOR_DELAY_S;
  const rotorDelayR = c.createDelay(0.1);
  rotorDelayR.delayTime.value = ROTOR_DELAY_S;
  const rotorAmL = c.createGain();
  const rotorAmR = c.createGain();
  const rotorPanL = c.createStereoPanner();
  rotorPanL.pan.value = -0.7;
  const rotorPanR = c.createStereoPanner();
  rotorPanR.pan.value = 0.7;
  const rotorGain = c.createGain();
  rotorGain.gain.value = 0.9;
  trem.connect(rotorIn);
  rotorIn.connect(rotorDelayL);
  rotorIn.connect(rotorDelayR);
  rotorDelayL.connect(rotorAmL).connect(rotorPanL).connect(rotorGain);
  rotorDelayR.connect(rotorAmR).connect(rotorPanR).connect(rotorGain);
  rotorGain.connect(out);
  const rotorOsc = c.createOscillator();
  rotorOsc.frequency.value = ROTOR_RATE_HZ;
  const rotorDepthL = c.createGain();
  rotorDepthL.gain.value = 0;
  const rotorDepthR = c.createGain();
  rotorDepthR.gain.value = 0;
  rotorOsc.connect(rotorDepthL).connect(rotorDelayL.delayTime);
  rotorOsc.connect(rotorDepthR).connect(rotorDelayR.delayTime);
  const rotorAmDepthL = c.createGain();
  rotorAmDepthL.gain.value = 0;
  const rotorAmDepthR = c.createGain();
  rotorAmDepthR.gain.value = 0;
  rotorOsc.connect(rotorAmDepthL).connect(rotorAmL.gain);
  rotorOsc.connect(rotorAmDepthR).connect(rotorAmR.gain);
  rotorOsc.start();

  return {
    rotorIn,
    rotorDelayL,
    rotorDelayR,
    rotorAmL,
    rotorAmR,
    rotorGain,
    rotorOsc,
    rotorDepthL,
    rotorDepthR,
    rotorAmDepthL,
    rotorAmDepthR,
  };
}

export function createReflections(c: AudioContext, trem: GainNode, out: GainNode) {
  const reflDelays: DelayNode[] = [];
  // Early reflections: sparse short feedback delays at incommensurate
  // times, tapped to alternating stereo positions. Models the first
  // wall/case reflections before any (separate-node) late reverb.
  const roomIn = c.createGain();
  const roomGain = c.createGain();
  roomGain.gain.value = 0;
  trem.connect(roomIn);
  REFL_TIMES_S.forEach((time, i) => {
    const delay = c.createDelay(0.2);
    delay.delayTime.value = time;
    const feedback = c.createGain();
    feedback.gain.value = REFL_FEEDBACK;
    const tap = c.createGain();
    tap.gain.value = 0.4 * Math.pow(0.72, i);
    const pan = c.createStereoPanner();
    pan.pan.value = REFL_PANS[i] ?? 0;
    roomIn.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(tap).connect(pan).connect(roomGain);
    reflDelays.push(delay);
  });
  roomGain.connect(out);

  return { roomIn, roomGain, reflDelays };
}

/** The runtime exposes the built nodes for parameter updates and teardown. */
export type RotorNodes = ReturnType<typeof createRotor>;
export type ReflectionNodes = ReturnType<typeof createReflections>;
