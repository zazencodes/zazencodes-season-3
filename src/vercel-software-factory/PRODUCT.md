# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite, React 19, TypeScript, Lucide, Geist and Geist Mono.

## Users

Developers requesting changes to a local Git repository and reviewing proposed patches.

## Product Purpose

Software Factory turns a request against a clean Git checkout into work that a developer can inspect and accept or discard.

## Capabilities and Constraints

Start from a clean repository’s committed HEAD. Each job has an isolated Vercel Sandbox. AI Gateway routes specification, implementation and three parallel reviews (code, security and edge cases) through a primary model and ordered fallbacks per stage. Developers can opt into an expiring public preview for supported projects.

The factory map explains the flow between local Git, Vercel Sandbox and AI Gateway. Job history, the execution timeline, checks, reports, events and patches come from the API. Never invent runs. Acceptance creates a local branch by default; the developer can choose unstaged working-tree changes instead. Discarding a job leaves the local repository unchanged.

## Brand Commitments

A precise, dark Vercel-style product dashboard. Keyboard-accessible controls and readable diffs.
