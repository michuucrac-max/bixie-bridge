import unittest

import discord
import disnake
import nextcord
from disnake.ext import commands as disnake_commands
from nextcord.ext import commands as nextcord_commands


class SourceSdkAliasTests(unittest.TestCase):
    def test_nextcord_exports_shared_compatibility_surface(self):
        self.assertIs(nextcord.Client, discord.Client)
        self.assertIs(nextcord.Embed, discord.Embed)
        self.assertIs(nextcord_commands.Bot, discord.ext.commands.Bot)
        self.assertIs(nextcord.ui, discord.ui)

    def test_disnake_exports_shared_compatibility_surface(self):
        self.assertIs(disnake.Client, discord.Client)
        self.assertIs(disnake.Embed, discord.Embed)
        self.assertIs(disnake_commands.Bot, discord.ext.commands.Bot)
        self.assertIs(disnake.app_commands, discord.app_commands)


if __name__ == "__main__":
    unittest.main()
