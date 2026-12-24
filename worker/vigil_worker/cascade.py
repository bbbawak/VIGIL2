def should_run_pose(tier_two_interesting: bool) -> bool:
    return tier_two_interesting


def should_run_action(proximity: bool, velocity_spike: bool, zone_priority: bool) -> bool:
    return (proximity and velocity_spike) or (zone_priority and velocity_spike)
