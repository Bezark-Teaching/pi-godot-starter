extends Control
## Wires the scene together and nothing else.
##
## Every visual piece lives in Main.tscn as a node, not as a rectangle built
## in code. That keeps the editor scene tree real, so the inspector and the
## Godot AI tools can see it. Ask pi to add a node, not a line in _ready().

@onready var _count: Label = %Count

var _pings: int = 0


func _ready() -> void:
	%Ping.pressed.connect(_on_ping_pressed)


func _on_ping_pressed() -> void:
	_pings += 1
	_count.text = "%d ping%s" % [_pings, "" if _pings == 1 else "s"]
