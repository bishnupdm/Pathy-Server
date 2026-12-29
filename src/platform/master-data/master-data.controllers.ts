import {
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { IsUUID } from "class-validator";

import { withMeta } from "../../common/http/api-response.js";
import {
  CreateCatalogueItemDto,
  SetStatusDto,
  UpdateCatalogueItemDto,
} from "../../master-data/dto/catalogue.dto.js";
import { CreateReferenceRangeDto } from "../../master-data/dto/reference-range.dto.js";
import {
  CreateParameterOptionDto,
  CreateTestDto,
  CreateTestParameterDto,
  TestQueryDto,
  UpdateTestDto,
  UpdateTestParameterDto,
} from "../../master-data/dto/test.dto.js";
import { ImportTestsDto } from "../../master-data/dto/test-import.dto.js";
import { CurrentOperator, OperatorMay, PlatformController } from "../operator.guard.js";
import type { Actor } from "../platform-log.service.js";
import { LIST_NAMES, MasterDataService } from "./master-data.service.js";
import type { ListName } from "./master-data.service.js";
import { MasterListsService } from "./master-lists.service.js";

const Id = (name: string) => Param(name, ParseUUIDPipe);

export class StartMasterDto {
  @IsUUID(undefined, { message: "Choose a laboratory." }) tenantId!: string;
}

/** Beginning the master list from one a laboratory already has. */
@PlatformController("master-data")
export class MasterListsController {
  constructor(private readonly lists: MasterListsService) {}

  @Get("sources")
  sources() {
    return this.lists.sources();
  }

  /** Owners only: that laboratory's prices go to every new one. */
  @OperatorMay()
  @Post("start")
  @HttpCode(HttpStatus.OK)
  start(@CurrentOperator() actor: Actor, @Body() dto: StartMasterDto) {
    return this.lists.start(actor, dto.tenantId);
  }
}

/** The tests every new laboratory is given its own copy of. */
@PlatformController("master-data/tests")
export class MasterTestsController {
  constructor(private readonly master: MasterDataService) {}

  @Get()
  async list(@Query() query: TestQueryDto) {
    const { rows, meta } = await this.master.listTests(query);
    return withMeta(rows, meta);
  }

  @Get(":id")
  read(@Id("id") id: string) {
    return this.master.readTest(id);
  }

  @OperatorMay("SUPPORT")
  @Post()
  add(@CurrentOperator() actor: Actor, @Body() dto: CreateTestDto) {
    return this.master.addTest(actor, dto);
  }

  /** 200 with a report, whether or not anything was written (docs/API.md §12.1). */
  @OperatorMay("SUPPORT")
  @Post("import")
  @HttpCode(HttpStatus.OK)
  importTests(@CurrentOperator() actor: Actor, @Body() dto: ImportTestsDto) {
    return this.master.importTests(actor, dto);
  }

  @OperatorMay("SUPPORT")
  @Patch(":id")
  change(@CurrentOperator() actor: Actor, @Id("id") id: string, @Body() dto: UpdateTestDto) {
    return this.master.changeTest(actor, id, dto);
  }

  @OperatorMay("SUPPORT")
  @Put(":id/status")
  setStatus(@CurrentOperator() actor: Actor, @Id("id") id: string, @Body() dto: SetStatusDto) {
    return this.master.setTestStatus(actor, id, dto.status);
  }

  // -------------------------------------------------------------- parameters

  @OperatorMay("SUPPORT")
  @Post(":id/parameters")
  addParameter(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Body() dto: CreateTestParameterDto,
  ) {
    return this.master.addParameter(actor, id, dto);
  }

  @OperatorMay("SUPPORT")
  @Patch(":id/parameters/:parameterId")
  changeParameter(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
    @Body() dto: UpdateTestParameterDto,
  ) {
    return this.master.changeParameter(actor, id, parameterId, dto);
  }

  @OperatorMay("SUPPORT")
  @Delete(":id/parameters/:parameterId")
  async removeParameter(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
  ) {
    await this.master.removeParameter(actor, id, parameterId);
    return { deleted: true };
  }

  @OperatorMay("SUPPORT")
  @Post(":id/parameters/:parameterId/options")
  addOption(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
    @Body() dto: CreateParameterOptionDto,
  ) {
    return this.master.addOption(actor, id, parameterId, dto);
  }

  @OperatorMay("SUPPORT")
  @Delete(":id/parameters/:parameterId/options/:optionId")
  async removeOption(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
    @Id("optionId") optionId: string,
  ) {
    await this.master.removeOption(actor, id, parameterId, optionId);
    return { deleted: true };
  }

  @OperatorMay("SUPPORT")
  @Post(":id/parameters/:parameterId/reference-ranges")
  setRange(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
    @Body() dto: CreateReferenceRangeDto,
  ) {
    return this.master.setRange(actor, id, parameterId, dto);
  }

  @OperatorMay("SUPPORT")
  @Delete(":id/parameters/:parameterId/reference-ranges/:rangeId")
  async removeRange(
    @CurrentOperator() actor: Actor,
    @Id("id") id: string,
    @Id("parameterId") parameterId: string,
    @Id("rangeId") rangeId: string,
  ) {
    await this.master.removeRange(actor, id, parameterId, rangeId);
    return { deleted: true };
  }
}

const List = () => Param("list", new ParseEnumPipe(LIST_NAMES));

/** Departments, specimen types and containers: what a test chooses from. */
@PlatformController("master-data/lists")
export class MasterItemsController {
  constructor(private readonly master: MasterDataService) {}

  @Get()
  read() {
    return this.master.lists();
  }

  @OperatorMay("SUPPORT")
  @Post(":list")
  add(
    @CurrentOperator() actor: Actor,
    @List() list: ListName,
    @Body() dto: CreateCatalogueItemDto,
  ) {
    return this.master.addItem(actor, list, dto);
  }

  @OperatorMay("SUPPORT")
  @Patch(":list/:id")
  change(
    @CurrentOperator() actor: Actor,
    @List() list: ListName,
    @Id("id") id: string,
    @Body() dto: UpdateCatalogueItemDto,
  ) {
    return this.master.changeItem(actor, list, id, dto);
  }

  @OperatorMay("SUPPORT")
  @Put(":list/:id/status")
  setStatus(
    @CurrentOperator() actor: Actor,
    @List() list: ListName,
    @Id("id") id: string,
    @Body() dto: SetStatusDto,
  ) {
    return this.master.setItemStatus(actor, list, id, dto.status);
  }
}
