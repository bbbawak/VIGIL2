"""Resolve a user-selected inference backend without silently faking GPU use."""
def resolve_device(request, torch):
    value = request.strip().lower()
    if value == "cpu":
        return value
    if value == "mps" and torch.backends.mps.is_available():
        return value
    if value == "cuda" and torch.cuda.is_available():
        return "cuda:0"
    if value.startswith("cuda:") and value[5:].isdigit() and int(value[5:]) < torch.cuda.device_count():
        return value
    raise ValueError("Requested inference device is unsupported or unavailable. Choose cpu or provision the device.")
