import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from "@nestjs/common";
import type { Request } from "express";

import { Public } from "../auth/decorators/public.decorator.js";
import { CompleteSignupDto, NewLaboratoryDto, SignupTokenDto } from "./dto/platform.dto.js";
import { SignupsService } from "./signups.service.js";

/** Opening a laboratory (docs/API.md §25). Nobody here has an account yet. */
@Public()
@Controller({ path: "auth/signup", version: "1" })
export class SignupsController {
  constructor(private readonly signups: SignupsService) {}

  /** Whether the sign-in page should offer it. */
  @Get()
  options() {
    return { open: this.signups.open() };
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async request(@Body() dto: NewLaboratoryDto, @Req() request: Request) {
    await this.signups.request(dto, request.ip ?? null);
    return { requested: true };
  }

  /** A POST so the token is never in a URL. */
  @Post("check")
  @HttpCode(HttpStatus.OK)
  check(@Body() dto: SignupTokenDto) {
    return this.signups.read(dto.token);
  }

  @Post("complete")
  @HttpCode(HttpStatus.OK)
  complete(@Body() dto: CompleteSignupDto, @Req() request: Request) {
    return this.signups.complete(dto.token, dto.password, dto.accepted, request.ip ?? null);
  }
}
