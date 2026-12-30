"""Persistent discord.ui View example using Matador buttons.

Run after installing the Bridge Matador extra. Persistent views must use
timeout=None and explicit custom_id values.
"""
import os

import discord
from discord.ext import commands


bot = commands.Bot(
    command_prefix="!",
    intents=discord.Intents.default(),
)


class ConfirmView(discord.ui.View):
    def __init__(self):
        super().__init__(timeout=None)

    @discord.ui.button(
        label="Confirm",
        style=discord.ui.ButtonStyle.primary,
        custom_id="bridge:confirm",
    )
    async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button):
        await interaction.response.send_message("Confirmed.")

    @discord.ui.select(
        placeholder="Choose a colour",
        custom_id="bridge:colour",
        options=[
            discord.ui.SelectOption(label="Violet", value="violet"),
            discord.ui.SelectOption(label="Blue", value="blue"),
        ],
    )
    async def colour(self, interaction: discord.Interaction, select: discord.ui.Select):
        await interaction.response.send_message("Selected: " + ", ".join(select.values))


@bot.command()
async def panel(ctx):
    await ctx.send("Choose an action:", view=ConfirmView())


async def setup_view():
    # Re-register callbacks when the bot restarts so old messages still work.
    bot.add_view(ConfirmView())


bot.setup_hook = setup_view
bot.run(os.environ["MATADOR_BOT_TOKEN"])
