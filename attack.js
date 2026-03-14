function updateGuessBitsLabel(v) {
    document.getElementById("guessBitsLabel").innerText = v;
}

let observedKs = "";

// --- Toy A5/1 config (same structure as visualizer) ---
const ATTACK_CFG = {
    X: { length: 19, taps: [13, 16, 17, 18], clockBit: 8, outputBit: 18 },
    Y: { length: 22, taps: [20, 21], clockBit: 10, outputBit: 21 },
    Z: { length: 23, taps: [7, 20, 21, 22], clockBit: 10, outputBit: 22 }
};

function majority(a, b, c) {
    return (a + b + c >= 2) ? 1 : 0;
}

function xorTaps(arr, taps) {
    let fb = 0;
    for (const t of taps) fb ^= arr[t];
    return fb;
}

function shiftRegister(arr, cfg) {
    const fb = xorTaps(arr, cfg.taps);
    for (let i = cfg.length - 1; i > 0; i--) {
        arr[i] = arr[i - 1];
    }
    arr[0] = fb;
}

function cloneState(state) {
    return {
        X: [...state.X],
        Y: [...state.Y],
        Z: [...state.Z]
    };
}

function makeCandidateState(xGuess, yGuess, zGuess, guessBits = 4) {
    const X = new Array(ATTACK_CFG.X.length).fill(0);
    const Y = new Array(ATTACK_CFG.Y.length).fill(0);
    const Z = new Array(ATTACK_CFG.Z.length).fill(0);

    const xb = xGuess.toString(2).padStart(guessBits, "0");
    const yb = yGuess.toString(2).padStart(guessBits, "0");
    const zb = zGuess.toString(2).padStart(guessBits, "0");

    for (let i = 0; i < guessBits; i++) {
        X[ATTACK_CFG.X.length - guessBits + i] = Number(xb[i]);
        Y[ATTACK_CFG.Y.length - guessBits + i] = Number(yb[i]);
        Z[ATTACK_CFG.Z.length - guessBits + i] = Number(zb[i]);
    }

    return { X, Y, Z };
}

function simulateCandidate(state, nBits) {
    const s = cloneState(state);

    const result = {
        keystream: "",
        xOut: [],
        yOut: [],
        zOut: [],
        zClocked: []
    };

    for (let i = 0; i < nBits; i++) {
        const cx = s.X[ATTACK_CFG.X.clockBit];
        const cy = s.Y[ATTACK_CFG.Y.clockBit];
        const cz = s.Z[ATTACK_CFG.Z.clockBit];
        const maj = majority(cx, cy, cz);

        const xWillClock = (cx === maj);
        const yWillClock = (cy === maj);
        const zWillClock = (cz === maj);

        if (xWillClock) shiftRegister(s.X, ATTACK_CFG.X);
        if (yWillClock) shiftRegister(s.Y, ATTACK_CFG.Y);
        if (zWillClock) shiftRegister(s.Z, ATTACK_CFG.Z);

        const xo = s.X[ATTACK_CFG.X.outputBit];
        const yo = s.Y[ATTACK_CFG.Y.outputBit];
        const zo = s.Z[ATTACK_CFG.Z.outputBit];
        const k = xo ^ yo ^ zo;

        result.keystream += k.toString();
        result.xOut.push(xo);
        result.yOut.push(yo);
        result.zOut.push(zo);
        result.zClocked.push(zWillClock);
    }

    return result;
}

// Ý tưởng paper-inspired:
// từ observed keystream và X/Y outputs của candidate,
// suy ra Z output bit ở mỗi bước:
//   z_i = k_i XOR x_i XOR y_i
//
// Nếu ở bước kế tiếp Z KHÔNG được clock mà z_i lại khác z_{i+1}
// => mâu thuẫn => loại candidate
function hasContradiction(sim, observed) {
    for (let i = 0; i < observed.length - 1; i++) {
        const k1 = Number(observed[i]);
        const k2 = Number(observed[i + 1]);

        const derivedZ1 = k1 ^ sim.xOut[i] ^ sim.yOut[i];
        const derivedZ2 = k2 ^ sim.xOut[i + 1] ^ sim.yOut[i + 1];

        const zNotClockedNext = (sim.zClocked[i + 1] === false);

        if (zNotClockedNext && derivedZ1 !== derivedZ2) {
            return true;
        }
    }
    return false;
}

function captureDemo() {
    if (!window.a51Bridge) {
        document.getElementById("attackResultBox").innerText =
            "Khong tim thay a51Bridge trong script.js";
        return;
    }

    const n = parseInt(document.getElementById("attackKnownBits").value || "8", 10);

    const state = window.a51Bridge.getState();
    if (!state.initialized) {
        document.getElementById("attackResultBox").innerText =
            "Hay bam Initialize LFSRs truoc.";
        return;
    }

    observedKs = window.a51Bridge.getNextKeystreamBits(n);

    document.getElementById("observedKeystream").innerText = observedKs;
    document.getElementById("attackResultBox").innerText =
        "Captured real keystream from current A5/1 state: " + observedKs;
}

function runDemoAttack() {
    if (!observedKs) {
        document.getElementById("attackResultBox").innerText =
            "Hay bam Capture Current Internal State truoc.";
        return;
    }

    const guessBits = parseInt(
        document.getElementById("guessBitsSlider").value,
        10
    );
    const prefilterBits = 5;

    const initialCandidates = [];
    const filteredCandidates = [];

    for (let gx = 0; gx < (1 << guessBits); gx++) {
        for (let gy = 0; gy < (1 << guessBits); gy++) {
            for (let gz = 0; gz < (1 << guessBits); gz++) {
                const candidateState = makeCandidateState(gx, gy, gz, guessBits);
                const sim = simulateCandidate(candidateState, observedKs.length);

                // Bước 1: lọc sơ bộ theo keystream prefix
                if (sim.keystream.substring(0, prefilterBits) === observedKs.substring(0, prefilterBits)) {
                    const label =
                        `X=${gx.toString(2).padStart(guessBits, "0")} ` +
                        `Y=${gy.toString(2).padStart(guessBits, "0")} ` +
                        `Z=${gz.toString(2).padStart(guessBits, "0")}`;

                    initialCandidates.push({
                        label,
                        sim
                    });

                    // Bước 2: loại trạng thái mâu thuẫn
                    if (!hasContradiction(sim, observedKs)) {
                        filteredCandidates.push(label);
                    }
                }
            }
        }
    }

    document.getElementById("candidateCount").innerText = filteredCandidates.length;

    let msg = "";
    msg += "Observed keystream: " + observedKs + "\n\n";
    const totalSearchSpace = Math.pow(2, guessBits * 3);

    msg += "Brute-force bits per register: " + guessBits + "\n";
    msg += "Total search space: 2^" + (guessBits * 3) + " = " + totalSearchSpace + "\n\n";
    msg += "[Stage 1] Candidates after prefix filter: " + initialCandidates.length + "\n";
    msg += "[Stage 2] Candidates after contradiction elimination: " + filteredCandidates.length + "\n\n";
    const reduction =
        ((initialCandidates.length - filteredCandidates.length) /
            initialCandidates.length * 100).toFixed(1);

    msg += "Reduction rate: " + reduction + "%\n\n";
    if (filteredCandidates.length === 0) {
        msg += "No surviving candidate.";
    } else {
        msg += "Surviving candidates:\n";
        msg += filteredCandidates.slice(0, 20).join("\n");

        if (filteredCandidates.length > 20) {
            msg += `\n... and ${filteredCandidates.length - 20} more`;
        }
    }

    document.getElementById("attackResultBox").innerText = msg;
}

function clearDemoAttack() {
    observedKs = "";
    document.getElementById("observedKeystream").innerText = "-";
    document.getElementById("candidateCount").innerText = "0";
    document.getElementById("attackResultBox").innerText = "";
}