"""Minimal discord.py-shaped bot running on Matador through Bixie Bridge.

Install from the repository checkout with:
    python -m pip uninstall discord.py py-cord
    python -m pip install ".[matador]"

Enable Message Content for the bot in the Matador developer portal.
"""
import os

import discord
from discord.ext import commands


bot = commands.Bot(
    command_prefix="!",
    intents=discord.Intents.default(),
)


@bot.event
async def on_ready():
    print("Connected as", bot.user.name)


@bot.command()
async def ping(ctx):
    await ctx.reply("Pong from Matador!")


@bot.command()
async def repeat(ctx, *, text: str):
    await ctx.send(text)


@bot.command()
async def status(ctx):
    embed = discord.Embed(
        title="Bixie Bridge",
        description="Python compatibility facade is running.",
        color=0x7755CC,
    )
    await ctx.send(embed=embed)


bot.run(os.environ["MATADOR_BOT_TOKEN"])
