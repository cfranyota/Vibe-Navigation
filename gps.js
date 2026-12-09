// Smooth motion from real GPS, which gives a position about once a second (with a few metres
// of error). Jumping or easing quickly to each fix makes the car lurch forward and stall every
// second. Instead the car keeps moving at its speed between fixes (dead reckoning) and each
// fix only nudges it toward where it should be by now.

export const GPS_PULL = 0.5;   // how quickly the car is pulled onto the predicted spot (per second)
export const GPS_SNAP = 25;    // further off than this (m): jump straight there
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

// How far to move the car this frame along its line of travel.
//   err: metres from where the car would be after this frame's travel to where the GPS says it
//        should be by now (the last fix moved on by speed × time since it came)
//   v:   speed (m/s), dt: frame time (s)
// While moving the car never goes backwards: a fix that lands behind it only slows it for a
// moment. Stopped, small GPS wander is ignored so the car doesn't creep about at a light.
export function gpsStep(err, v, dt) {
  const travel = v * dt;
  if (Math.abs(err) > GPS_SNAP) return travel + err;
  if (v < 0.3) return travel + (Math.abs(err) > 8 ? err * ease(GPS_PULL, dt) : 0);
  return travel + Math.max(-travel * 0.9, err * ease(GPS_PULL, dt));
}

// Draw every Nth screen refresh so frames are evenly spaced: aiming for 45 fps on a 60 Hz
// screen would alternate long and short frames, which looks like stutter while the view moves.
export const drawEvery = (fps, refreshDt) => Math.max(1, Math.round(1 / fps / refreshDt));
