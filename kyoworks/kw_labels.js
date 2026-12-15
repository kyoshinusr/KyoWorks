// KyoWorks display names: the one place that turns data names (kw_data.js: slot kinds, part ids) into what the player reads.
// Anything missing here falls back to a cleaned-up data label (kw.js slotNames); unknown repeats in one part get ALT. Hex words have their own column; dev mode
// (D key or ?dev=1) adds internal names, test badges and slot kinds.
export const KW_LABELS = {
  // by slot id, for slots whose kind repeats inside one part (cut content, a second family of finishes)
  ids: {
    'cut_content/bonnet': 'CUT HOOD', 'cut_content/diffuser': 'CUT DIFFUSER', 'materials_more/int_trim1': 'TRIM EXTRA FINISHES',
  },
  parts: {
    body: 'BODY', hood: 'HOOD', engine: 'ENGINE', bumper_f: 'FRONT BUMPER', bumper_r: 'REAR BUMPER', headlights: 'HEADLIGHTS',
    taillights: 'TAILLIGHTS', wheel_lf: 'WHEELS', wheel_rf: 'WHEELS', wheel_lr: 'WHEELS', wheel_rr: 'WHEELS', mirrors: 'MIRRORS',
    interior: 'INTERIOR', spoiler: 'SPOILER',
  },
  slots: {
    // body
    paint1_colour: 'PAINT', susp: 'RIDE HEIGHT', suspFront: 'FRONT RIDE HEIGHT', suspRear: 'REAR RIDE HEIGHT', ext_bodyshell: 'BODY SHELL', window_tints: 'WINDOW TINT', wear_bodywork: 'WEAR',
    stickers_body_main: 'STICKERS',
    // hood
    bonnet: 'HOOD',
    // bumpers
    ext_bumper_f_detail: 'BUMPER TRIM', ext_splitter_f: 'SPLITTER', ext_bumper_canards: 'CANARDS', stickers_bumper_front: 'STICKERS',
    ext_bumper_r_detail: 'BUMPER TRIM', ext_diffuser: 'DIFFUSER', diffuser: 'DIFFUSER', ext_splitter_r: 'REAR SPLITTER',
    bumper_r_dangle: 'BUMPER DANGLER', stickers_bumper_rear: 'STICKERS',
    // wheels
    wheel_camber: 'CAMBER', wheel_camber_front: 'FRONT CAMBER', wheel_camber_rear: 'REAR CAMBER',
    wheel_spacing: 'SPACING', wheel_spacing_front: 'FRONT SPACING', wheel_spacing_rear: 'REAR SPACING',
    wheel_width: 'WHEEL WIDTH', wheel_width_front: 'FRONT WIDTH', wheel_width_rear: 'REAR WIDTH',
    wheel_size: 'WHEEL SIZE', wheel_size_front: 'FRONT SIZE', wheel_size_rear: 'REAR SIZE',
    rim_size_front: 'FRONT RIM SIZE', rim_size_rear: 'REAR RIM SIZE', rim_offset: 'RIM OFFSET', rim1_colour: 'RIM COLOR', rim1_type: 'RIM FINISH',
    wheel_center_cap: 'CENTER CAP', lights_rims: 'RIM LIGHTS',
    // lights
    light_tint_front: 'HEADLIGHT TINT', indicator_tint_front: 'INDICATOR TINT', light_tint_rear: 'TAILLIGHT TINT', indicator_tint_rear: 'INDICATOR TINT',
    // engine
    eng_cage: 'ENGINE CAGE', eng_cover: 'ENGINE COVER', eng_belt: 'BELT', eng_braided_hose: 'BRAIDED HOSES', eng_cables: 'CABLES', eng_fan: 'FAN',
    // interior
    int_swatch1_colour: 'SEAT COLOR', int_swatch2_colour: 'DASH COLOR', int_swatch3_colour: 'DOOR COLOR', int_swatch4_colour: 'TRIM COLOR',
    int_carpet: 'CARPET', int_trim1: 'INTERIOR TRIM', int_door_lower: 'LOWER DOORS', int_seat_back: 'SEAT BACKS', int_steer_center: 'WHEEL CENTER',
    int_rollcage_padding: 'CAGE PADDING', int_rollcage: 'ROLL CAGE', respray_int_rollcage: 'CAGE COLOR', respray_int_seat_inner: 'SEAT INNER COLOR',
    respray_int_seat_center: 'SEAT CENTER COLOR', respray_int_roof_lining: 'HEADLINER COLOR', respray_int_steering_center: 'WHEEL CENTER COLOR',
    seat_lf: 'DRIVER SEAT', seat_rf: 'PASSENGER SEAT',
    // mirrors, spoiler
    ext_mirror_detail: 'MIRROR TRIM', spoiler: 'SPOILER', ext_spoiler_tips: 'SPOILER TIPS', boot_lip_spoiler: 'LIP SPOILER',
  },
};
