"""Initial discord.ui compatibility for Matador buttons and single-select menus.

Only persistent views are supported because Matador does not expose Discord's
view timeout lifecycle. Unsupported styles and component semantics fail early.
"""
from __future__ import annotations

import uuid
from typing import Any, Callable


class ButtonStyle:
    primary = 1
    secondary = 2
    success = 3
    danger = 4
    link = 5
    blurple = primary
    grey = secondary
    gray = secondary
    green = success
    red = danger


class SelectOption:
    def __init__(
        self,
        *,
        label: str,
        value: str | None = None,
        description: str | None = None,
        emoji: Any = None,
        default: bool = False,
    ) -> None:
        if not label:
            raise ValueError("SelectOption.label is required.")
        if emoji is not None or default:
            raise ValueError("Select option emoji/default selection are not supported by Matador menus.")
        if description is not None:
            raise ValueError("Select option descriptions are not supported by Matador menus.")
        self.label = str(label)
        self.value = str(value if value is not None else label)
        self.description = description


class Button:
    def __init__(
        self,
        *,
        label: str,
        style: int = ButtonStyle.secondary,
        custom_id: str | None = None,
        url: str | None = None,
        disabled: bool = False,
        row: int | None = None,
        callback: Callable[..., Any] | None = None,
    ) -> None:
        if not label:
            raise ValueError("Button.label is required.")
        if disabled:
            raise ValueError("Disabled buttons are not supported by Matador.")
        if row is not None:
            raise ValueError("Explicit Discord component rows cannot be preserved by Matador.")
        self._generated_custom_id = custom_id is None and not url
        if url:
            if custom_id is not None or callback is not None or style != ButtonStyle.link:
                raise ValueError("URL buttons must use link style and cannot have a callback or custom_id.")
        else:
            if style == ButtonStyle.link:
                raise ValueError("Link-style buttons require a URL.")
            if style not in (ButtonStyle.primary, ButtonStyle.secondary, ButtonStyle.success, ButtonStyle.danger):
                raise ValueError("Unknown button style.")
            custom_id = custom_id or uuid.uuid4().hex
        self.label = str(label)
        self.style = style
        self.custom_id = custom_id
        self.url = url
        self.disabled = False
        self.callback = callback
        self.row = row
        self.view: View | None = None

    def to_matador(self) -> dict[str, Any]:
        if self.url:
            return {"label": self.label, "url": self.url}
        if not self.custom_id:
            raise ValueError("Interactive buttons require a stable custom_id.")
        return {
            "id": self.custom_id,
            "label": self.label,
            "main": self.style == ButtonStyle.primary,
        }


class Select:
    def __init__(
        self,
        *,
        placeholder: str | None = None,
        custom_id: str | None = None,
        options: list[SelectOption] | None = None,
        min_values: int = 1,
        max_values: int = 1,
        disabled: bool = False,
        row: int | None = None,
        callback: Callable[..., Any] | None = None,
    ) -> None:
        if disabled:
            raise ValueError("Disabled select menus are not supported by Matador.")
        if row is not None:
            raise ValueError("Explicit Discord component rows cannot be preserved by Matador.")
        if min_values != 1 or max_values != 1:
            raise ValueError("Only single-select menus are supported.")
        self.placeholder = placeholder or "Choose an option"
        self._generated_custom_id = custom_id is None
        self.custom_id = custom_id or uuid.uuid4().hex
        self.options = list(options or [])
        if not self.options:
            raise ValueError("Select menus need at least one option.")
        self.callback = callback
        self.min_values = min_values
        self.max_values = max_values
        self.values: list[str] = []
        self.view: View | None = None

    def to_matador(self) -> dict[str, Any]:
        return {
            "id": self.custom_id,
            "hint": self.placeholder,
            "choices": [
                {"label": option.label, "value": option.value}
                for option in self.options
            ],
        }


class View:
    def __init__(self, *, timeout: float | None = 180) -> None:
        self.timeout = timeout
        self.children: list[Button | Select] = []
        for base in reversed(type(self).mro()):
            for attribute_name, function in base.__dict__.items():
                metadata = getattr(function, "__bridge_ui_item__", None)
                if not metadata:
                    continue
                callback = getattr(self, attribute_name)
                if metadata["type"] == "button":
                    item = Button(**metadata["kwargs"], callback=callback)
                else:
                    item = Select(**metadata["kwargs"], callback=callback)
                self.add_item(item)

    def add_item(self, item: Button | Select) -> "View":
        if not isinstance(item, (Button, Select)):
            raise TypeError("View children must be Button or Select instances.")
        if item.view is not None:
            raise ValueError("This component already belongs to a view.")
        if item.custom_id and any(
            child.custom_id == item.custom_id for child in self.children
        ):
            raise ValueError("Duplicate component custom_id: " + item.custom_id)
        item.view = self
        self.children.append(item)
        return self

    def remove_item(self, item: Button | Select) -> "View":
        if item in self.children:
            self.children.remove(item)
            item.view = None
        return self

    def clear_items(self) -> "View":
        for item in self.children:
            item.view = None
        self.children.clear()
        return self

    def to_matador(self) -> dict[str, list[dict[str, Any]]]:
        if self.timeout is not None:
            raise ValueError(
                "Matador has no verified view timeout lifecycle. Use View(timeout=None) "
                "for a persistent component view."
            )
        buttons = []
        menus = []
        for item in self.children:
            if getattr(item, "_generated_custom_id", False):
                raise ValueError(
                    "Persistent views require an explicit custom_id for every button and select."
                )
            if item.callback is None and not (isinstance(item, Button) and item.url):
                raise ValueError("Every interactive component needs a callback.")
            if isinstance(item, Button):
                buttons.append(item.to_matador())
            else:
                menus.append(item.to_matador())
        if len(buttons) > 25:
            raise ValueError("Matador supports at most 25 buttons per message.")
        if len(menus) > 5:
            raise ValueError("Matador supports at most 5 menus per message.")
        result = {}
        if buttons:
            result["buttons"] = buttons
        if menus:
            result["menus"] = menus
        return result


def button(
    *,
    label: str,
    style: int = ButtonStyle.secondary,
    custom_id: str | None = None,
    url: str | None = None,
    disabled: bool = False,
    row: int | None = None,
):
    def decorate(function: Callable[..., Any]):
        function.__bridge_ui_item__ = {
            "type": "button",
            "kwargs": {
                "label": label,
                "style": style,
                "custom_id": custom_id,
                "url": url,
                "disabled": disabled,
                "row": row,
            },
        }
        return function
    return decorate


def select(
    *,
    placeholder: str | None = None,
    custom_id: str | None = None,
    options: list[SelectOption] | None = None,
    min_values: int = 1,
    max_values: int = 1,
    disabled: bool = False,
    row: int | None = None,
):
    def decorate(function: Callable[..., Any]):
        function.__bridge_ui_item__ = {
            "type": "select",
            "kwargs": {
                "placeholder": placeholder,
                "custom_id": custom_id,
                "options": options,
                "min_values": min_values,
                "max_values": max_values,
                "disabled": disabled,
                "row": row,
            },
        }
        return function
    return decorate


__all__ = [
    "Button", "ButtonStyle", "Select", "SelectOption", "View", "button", "select"
]
