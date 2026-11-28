"""Checks for helper_core that need no network. Run: python test_core.py"""
import helper_core as c

assert c.pick_model(12 * 1024) == "qwen3.5:9b"
assert c.pick_model(8 * 1024) == "qwen3.5:9b"
assert c.pick_model(24 * 1024) == "qwen3.5:27b"
i = c.tidy_idea({"title": "rain gauge — digital", "category": "outdoors", "lo": "$12", "hi": "9", "why": "Fun – useful", "search": ""})
assert i == {"title": "Rain gauge, digital", "category": "Outdoors", "lo": 12, "hi": 12, "why": "Fun, useful", "search": "Rain gauge, digital"}, i
assert c.tidy_idea({"title": "x", "category": "Nope"})["category"] == "Other"
assert c.guess_count("20 ideas for teen girls into art under $50") == 20
assert c.guess_count("ideas for a cat lover") == 10
assert c.clean_term("Teen Art!") == "teen art" and c.clean_term("ab") == ""
assert len(c.new_token()) >= 40
m = c.factor_messages([{"t": "Kite", "c": "Outdoors"}], ["Outdoors"])
assert "0. Kite (Outdoors)" in m[1]["content"]
assert "don't repeat" in c.gap_messages("weather", 10, ["Rain gauge"])[1]["content"]
print("helper_core checks pass")
