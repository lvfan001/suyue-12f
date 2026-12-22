// Architectural schematic floorplan for 苏悦 12F. Units are SVG user units.
export const viewBox = "0 0 1080 1800";
export const shell = {
  poly: [
    [36, 28],
    [1008, 28],
    [1008, 612],
    [1048, 612],
    [1048, 1768],
    [36, 1768],
  ],
  windows: [
    [[44, 34], [1000, 34]],
    [[1002, 36], [1002, 606]],
    [[1042, 620], [1042, 1762], [44, 1762]],
    [[42, 36], [42, 1760]],
  ],
};

// East office: 4 equal strips west->east (west desks | aisle | east desks | window)
// 2 columns x 3 equidistant rows; homeDesk is west column row 1 (closest to E3)
export const desks = [0, 2].flatMap((column) =>
  [252, 390, 528].map((y) => [720 + (column + 0.5) * 72, y])
);
export const homeDesk = { pos: desks[0], ariaLabel: "工位，E3 门口第一位" };

const block = (id, name, x, y, w, h) => ({ id, name, rect: [x, y, w, h] });

export const landmarks = [
  block("office1", "办公室", 36, 28, 148, 92),
  block("office2", "办公室", 184, 28, 128, 92),
  block("teaN", "茶水", 312, 28, 356, 92),
  block("office3", "办公室", 668, 28, 148, 92),
  block("officeW", "办公区", 36, 166, 224, 478),
  {
    ...block("officeE", "办公区", 720, 176, 288, 436),
    openings: [210, 276, 384, 464, 544].map((y) => [720, y]),
  },
  block("front", "前台", 104, 1068, 112, 22),
  block("study", "自习区", 36, 1136, 130, 632),
  block("teaC", "茶水", 720, 1016, 184, 80),
  block("hall", "电梯厅", 312, 976, 356, 108),
];

// Unified architectural north & south core monoliths flanking the open lift lobby.
export const core = [
  block("landing", "", 422, 286, 136, 78),
  block("coreN", "北核心筒", 312, 364, 356, 612),
  block("coreS", "南核心筒", 312, 1084, 356, 404),
];

export const rooms = [];
const nodes = {};
const edges = [];
const roomDoorNode = {};

const point = (x, y) => {
  const key = `${x}_${y}`;
  nodes[key] = [x, y];
  return key;
};

const segments = [];
function line(x, y, u, v) {
  point(x, y);
  point(u, v);
  segments.push([x, y, u, v]);
}

// Primary architectural circulation spines & cross-corridors
line(286, 144, 286, 1516); // West spine
line(694, 144, 694, 1516); // East spine
line(286, 144, 912, 144);  // North spine
line(286, 1030, 694, 1030); // Lift lobby concourse
line(694, 634, 926, 634);  // Mid-north cross corridor
line(926, 634, 926, 1652); // Far-east corridor (C/D)
line(694, 1118, 926, 1118); // Mid-south cross corridor (below C tea)
line(232, 1516, 926, 1516); // South upper corridor
line(568, 1516, 568, 1652); // Central B-zone passage
line(216, 1652, 926, 1652); // South lower corridor
line(134, 666, 286, 666);  // West lobby to A1

// Lift lobby concourse center (default route origin when prior room is unknown/online)
point(490, 1030);

// Home desk -> middle aisle -> officeE portal opposite E3 -> East spine
line(...homeDesk.pos, 828, 252);
line(828, 252, 828, 276);
line(828, 276, 694, 276);
point(720, 276);

const LARGE_ROOM_IDS = new Set([
  "A1",
  "B11", "B12", "B13", "B14", "B15", "B16",
  "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9",
  "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8",
]);

function room(id, name, x, y, w, h, side, offset, lane) {
  const vertical = side === "E" || side === "W";
  const dx = vertical ? x + (side === "E" ? w : 0) : x + offset;
  const dy = vertical ? y + offset : y + (side === "S" ? h : 0);
  const door = { side, pos: [dx, dy], width: 16 };
  const sign = side === "E" || side === "S" ? 1 : -1;
  const labelPos = [x + w / 2, y + h / 2];
  const badgePos = vertical ? [dx + sign * 18, dy] : [dx, dy + sign * 18];
  rooms.push({
    id,
    zone: id[0],
    roomSize: LARGE_ROOM_IDS.has(id) ? "large" : "small",
    name,
    rect: [x, y, w, h],
    door,
    labelPos,
    badgePos,
    omoPos: [x + w - 11, y + 11],
  });
  roomDoorNode[id] = point(dx, dy);
  line(dx, dy, vertical ? lane : dx, vertical ? dy : lane);
}

// Zone A (West)
room("A1", "伦敦", 36, 688, 196, 144, "N", 98, 666);
for (let i = 0; i < 5; i++) {
  room(`A${2 + i}`, null, 166, 1196 + i * 60, 94, 60, "E", 30, 286);
}

// Zone B (South inner B1-B10 & outer B16-B11)
for (let i = 0; i < 5; i++) {
  room(`B${1 + i}`, null, 232 + i * 62, 1542, 62, 88, "N", 31, 1516);
}
for (let i = 0; i < 5; i++) {
  room(`B${6 + i}`, null, 590 + i * 62, 1542, 62, 88, "N", 31, 1516);
}
const south = [166, 296, 426, 557, 687, 818, 948];
[
  "香港大学",
  "香港科技大学",
  "香港中文大学",
  "麦吉尔大学",
  "多伦多大学",
  "华威大学",
].forEach((name, i) =>
  room(`B${16 - i}`, name, south[i], 1676, south[i + 1] - south[i], 92, "N", 65, 1652)
);

// Zone C (Central-east twin columns)
for (let i = 0; i < 12; i++) {
  const y = i < 6 ? 656 + i * 60 : 1138 + (i - 6) * 60;
  room(`C${12 - i}`, null, 720, y, 92, 60, "W", 30, 694);
  room(`C${13 + i}`, null, 812, y, 92, 60, "E", 30, 926);
}

// Zone D (East cantilevered facade D9 -> D1)
const east = [612, 748, 932, 1088, 1196, 1304, 1420, 1554, 1644, 1768];
[
  "牛津大学",
  "剑桥大学",
  "帝国理工学院",
  null,
  "伦敦大学学院",
  "伦敦政治经济学院",
  "伦敦国王学院",
  "曼彻斯特大学",
  "爱丁堡大学",
].forEach((name, i) => {
  const h = east[i + 1] - east[i];
  const doorOffset = i === 8 ? 8 : Math.max(24, h - 26);
  room(`D${9 - i}`, name, 948, east[i], 100, h, "W", doorOffset, 926);
});

// Zone E (North of core)
room("E1", "纽约", 816, 28, 192, 92, "S", 96, 144);
room("E5", "哈佛大学", 422, 166, 136, 120, "N", 68, 144);
["麻省理工学院", "康奈尔大学", "宾夕法尼亚大学"].forEach((name, i) =>
  room(`E${6 + i}`, name, 312, 166 + 66 * i, 110, 66, "W", 44, 286)
);
["斯坦福大学", "普林斯顿大学", "耶鲁大学"].forEach((name, i) =>
  room(`E${4 - i}`, name, 558, 166 + 66 * i, 110, 66, "E", 44, 694)
);

// Split at every collinear waypoint. Weight by actual distance, never hop count.
for (const [x, y, u, v] of segments) {
  const onLine = Object.keys(nodes)
    .filter((key) => {
      const [a, b] = nodes[key];
      return (
        a >= Math.min(x, u) &&
        a <= Math.max(x, u) &&
        b >= Math.min(y, v) &&
        b <= Math.max(y, v)
      );
    })
    .sort((a, b) => nodes[a][0] - nodes[b][0] || nodes[a][1] - nodes[b][1]);
  for (let i = 1; i < onLine.length; i++) {
    const a = onLine[i - 1];
    const b = onLine[i];
    edges.push([
      a,
      b,
      Math.abs(nodes[a][0] - nodes[b][0]) + Math.abs(nodes[a][1] - nodes[b][1]),
    ]);
  }
}

export const navGraph = {
  nodes,
  edges,
  roomDoorNode,
  homeDeskNode: point(...homeDesk.pos),
  liftLobbyNode: point(490, 1030),
};
