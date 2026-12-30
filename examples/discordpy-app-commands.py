"""A multi-server slash-command bot using the discord.py-shaped Bridge facade.

Run from the Bridge repository root after installing the Matador extra:
    python -m pip uninstall -y discord.py py-cord
    python -m pip install ".[matador]"

Set MATADOR_BOT_TOKEN. Bridge discovers every joined server automatically.
"""
import os

import discord
from discord import app_commands
from discord.ext import commands


class ExampleBot(commands.Bot):
    async def setup_hook(self):
        # No IDs needed: Bridge waits for Gateway READY and discovers
        # every server this bot has joined. New servers are synced on join.
        await self.tree.sync()


bot = ExampleBot(
    command_prefix="!",
    intents=discord.Intents.default(),
)


@bot.tree.command(name="hello", description="Say hello to someone")
@app_commands.describe(name="The person to greet")
async def hello(interaction: discord.Interaction, name: str):
    await interaction.response.send_message(f"Hello, {name}!")


@bot.tree.command(name="about", description="Show this bot's compatibility status")
async def about(interaction: discord.Interaction):
    embed = discord.Embed(
        title="Bixie Bridge",
        description="Python slash commands are running through Matador.",
        color=0x7755CC,
    )
    await interaction.response.send_message(embed=embed)


bot.run(os.environ["MATADOR_BOT_TOKEN"])
