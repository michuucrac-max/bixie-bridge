"""A slash-command bot using the discord.py-shaped Bridge facade.

Run from the Bridge repository root after installing the Matador extra:
    python -m pip uninstall -y discord.py py-cord
    python -m pip install ".[matador]"

Set MATADOR_BOT_TOKEN and MATADOR_TEST_SERVER_ID first.
"""
import os

import discord
from discord import app_commands
from discord.ext import commands


class ExampleBot(commands.Bot):
    async def setup_hook(self):
        # Sync is restricted to this test server. It only creates missing
        # commands; it never replaces Matador's complete command list.
        await self.tree.sync(
            guild=discord.Object(id=os.environ["MATADOR_TEST_SERVER_ID"])
        )


bot = ExampleBot(
    command_prefix="!",
    intents=discord.Intents.default(),
    test_server=os.environ["MATADOR_TEST_SERVER_ID"],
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
