// Spine width step tables: (first page count, spine width in inches).
// Generated from Blurb's PDF to Book calculator (November 2026) by sampling
// every page count boundary (binary search over even page counts). Photo-book tables were measured on the
// Standard Landscape size; spines do not depend on trim size.

/// Standard paper, softcover (also Premium Magazine).
pub static PHOTO_STANDARD_SOFT: Steps = &[
    (20, 0.056), (30, 0.125), (58, 0.181), (86, 0.25), (114, 0.306), (142, 0.375), (170, 0.431),
    (198, 0.5), (226, 0.556), (254, 0.625), (282, 0.681), (310, 0.75), (338, 0.806), (366, 0.875),
    (394, 0.931), (422, 1.0),
];
/// Standard paper, hardcover (dust jacket and ImageWrap share boards).
pub static PHOTO_STANDARD_HARD: Steps =
    &[(20, 0.458), (74, 0.569), (148, 0.75), (222, 0.917), (296, 1.097), (370, 1.236)];
/// Premium lustre / matte paper, softcover.
pub static PHOTO_PREMIUM_SOFT: Steps = &[
    (20, 0.056), (22, 0.125), (42, 0.181), (64, 0.25), (84, 0.306), (106, 0.375), (126, 0.431),
    (148, 0.5), (168, 0.556), (190, 0.625), (210, 0.681), (232, 0.75),
];
pub static PHOTO_PREMIUM_HARD: Steps = &[(20, 0.458), (52, 0.569), (102, 0.75), (162, 0.917), (202, 1.097)];
/// Mohawk Superfine Eggshell / proPhoto Pearl, softcover.
pub static PHOTO_PRO_SOFT: Steps = &[
    (20, 0.125), (34, 0.181), (52, 0.25), (68, 0.306), (86, 0.375), (102, 0.431), (120, 0.5),
    (136, 0.556), (152, 0.625), (170, 0.681), (186, 0.75), (204, 0.806), (220, 0.875), (238, 0.931),
];
pub static PHOTO_PRO_HARD: Steps = &[
    (20, 0.458), (42, 0.569), (82, 0.75), (122, 0.917), (162, 1.097), (202, 1.236),
];
pub static TRADE_STANDARD_HARD: Steps = &[
    (24, 0.25), (56, 0.319), (80, 0.375), (104, 0.444), (128, 0.5), (152, 0.569), (176, 0.625),
    (200, 0.694), (224, 0.75), (248, 0.819), (272, 0.875), (296, 0.944), (320, 1.0), (344, 1.069),
    (368, 1.125), (392, 1.194), (416, 1.25), (440, 1.319), (464, 1.375),
];
/// Trade B&W softcover: sampled points (pages, spine in points). Blurb's
/// values step by 1 pt, so we interpolate; results can be off by ~1 pt.
pub static TRADE_BW_SOFT_SAMPLES: &[(usize, f64)] = &[
    (24, 4.0), (28, 5.0), (32, 5.0), (40, 6.0), (60, 9.0), (100, 15.0), (160, 25.0), (240, 37.0),
    (320, 49.0), (400, 60.0), (480, 70.0),
];
pub static TRADE_BW_HARD: Steps = &[
    (24, 0.25), (100, 0.319), (126, 0.375), (154, 0.444), (184, 0.5), (216, 0.569), (246, 0.625),
    (276, 0.694), (306, 0.75), (338, 0.819), (370, 0.875), (404, 0.944), (440, 1.0), (474, 1.069),
];
